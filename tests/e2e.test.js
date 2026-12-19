/*
 * Testes de ponta a ponta em navegador real (Chromium), com duas pessoas em contextos isolados.
 * Requer: npm i --no-save playwright-core   e um Chrome/Edge instalado (ou ZYZ_CHROME=caminho do executável).
 * Rodar:  npm run test:e2e
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

let chromium;
try { ({ chromium } = require('playwright-core')); } catch { /* sem playwright-core: os testes são pulados */ }

const root = path.resolve(__dirname, '..');
const port = process.env.ZYZ_CHANNEL === 'msedge' ? 45681 : 45680;
const baseUrl = `http://127.0.0.1:${port}`;
const skip = chromium ? false : 'playwright-core não instalado (npm i --no-save playwright-core)';
let serverProcess; let browser;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const consoleProblems = [];

test.before(async () => {
  if (skip) return;
  serverProcess = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  for (let i = 0; i < 100; i += 1) { try { if ((await fetch(`${baseUrl}/healthz`)).ok) break; } catch { /* ainda subindo */ } await wait(50); }
  const options = { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=user-gesture-required', '--no-sandbox'] };
  if (process.env.ZYZ_CHROME) options.executablePath = process.env.ZYZ_CHROME; else options.channel = process.env.ZYZ_CHANNEL || 'chrome';
  browser = await chromium.launch(options);
});
test.after(async () => { await browser?.close(); serverProcess?.kill(); });

async function newUser(name, { link = baseUrl, viewport = { width: 1440, height: 860 }, mobile = false, blockSound = false, delayDescriptions = 0 } = {}) {
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, acceptDownloads: true });
  await context.addInitScript(({ mobile: noCapture, blockSound: block }) => {
    if (noCapture) Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: undefined });
    else if (navigator.mediaDevices?.getDisplayMedia) {
      const original = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices); window.__displays = [];
      navigator.mediaDevices.getDisplayMedia = async (...args) => { const stream = await original(...args); window.__displays.push(stream); return stream; };
    }
    if (block) { const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function (...args) { if (!this.muted && !window.__allowSound) return Promise.reject(new DOMException('bloqueado', 'NotAllowedError')); return play.apply(this, args); }; }
  }, { mobile, blockSound });
  const page = await context.newPage();
  page.problems = [];
  page.on('pageerror', error => page.problems.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (['warning','error'].includes(message.type()) && !/ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(message.text()))
      page.problems.push(`console: ${message.text()}`);
  });
  if (delayDescriptions) await page.route('**/signal', async route => { if (route.request().method() === 'POST' && (route.request().postData() || '').includes('"description"')) await wait(delayDescriptions); await route.continue(); });
  await page.goto(link);
  await page.fill('#displayNameInput', name); await page.press('#displayNameInput', 'Enter');
  page.user = name;
  return page;
}
async function createRoom(page) {
  await page.click('#createRoomButton');
  await page.waitForFunction(() => document.querySelector('#roomStatus').textContent === 'Conectado à sala');
  return page.inputValue('#inviteLink');
}
const dockClick = async (page, selector) => { await page.mouse.move(420, 260); await page.mouse.move(430, 270); await page.click(selector); };
const waitFrames = (page, timeout = 20000) => page.waitForFunction(() => { const v = document.querySelector('#stage'); return v.srcObject && v.readyState >= 2 && v.videoWidth > 0 && !v.paused && v.currentTime > 0.5; }, null, { timeout });
const text = (page, selector) => page.locator(selector).first().textContent();
async function connectedPair({ aOptions, bOptions } = {}) {
  const a = await newUser('Origem', aOptions); const link = await createRoom(a); const b = await newUser('destino', { ...bOptions, link });
  await a.waitForFunction(() => document.querySelector('#peerName').textContent === 'destino');
  await b.waitForFunction(() => document.querySelector('#peerName').textContent === 'Origem');
  return { a, b, link };
}
test.afterEach(async () => { for (const context of browser?.contexts() || []) { for (const page of context.pages()) consoleProblems.push(...(page.problems || [])); await context.close(); } });

test('identidade: o produto se chama exatamente "zyz"', { skip }, async () => {
  const page = await newUser('Origem');
  assert.equal(await page.title(), 'zyz');
  const meta = await page.evaluate(() => [...document.querySelectorAll('meta[name="application-name"],meta[name="description"],meta[property^="og:"]')].map(tag => tag.content));
  assert.ok(meta.length >= 4 && meta.every(value => value === 'zyz'), `metadados: ${meta}`);
  const visible = await page.evaluate(() => document.body.innerText);
  assert.doesNotMatch(visible, /StreamForge|ZyzStage|Apenas Zyz/i);
  assert.match(await page.evaluate(() => document.querySelector('link[rel=icon]').getAttribute('href')), /zyz-icon\.svg/);
  assert.equal(await page.locator('video').count(), 1, 'tem que existir um único palco');
  assert.equal(await page.getByText('Transmissão recebida', { exact: false }).count(), 0);
});

test('compartilhar tela: quem assiste vê imagem de verdade no palco único e os estados aparecem', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair();
  await a.click('#shareButton');
  await waitFrames(a); await waitFrames(b);
  assert.equal(await b.evaluate(() => document.querySelector('#stageShell').dataset.mode), 'remote');
  assert.equal(await b.evaluate(() => document.querySelector('#stageShell').classList.contains('has-frames')), true);
  assert.equal(await b.locator('#stageEmpty').isHidden(), true, 'a camada de espera some quando há imagem');
  assert.equal(await text(a, '#selfState'), 'Transmitindo'); assert.equal(await text(a, '#peerState'), 'Assistindo');
  assert.equal(await text(b, '#selfState'), 'Assistindo'); assert.equal(await text(b, '#peerState'), 'Transmitindo');
  assert.match(await text(b, '#stageModeLabel'), /TRANSMISSÃO AO VIVO/); assert.match(await text(a, '#stageModeLabel'), /TRANSMISSÃO AO VIVO/);
  await b.waitForFunction(() => /\d+ × \d+/.test(document.querySelector('#resolutionMetric').textContent));
  const pixels = await b.evaluate(() => { const v = document.querySelector('#stage'); const c = document.createElement('canvas'); c.width = 64; c.height = 36; const x = c.getContext('2d'); x.drawImage(v, 0, 0, 64, 36); const d = x.getImageData(0, 0, 64, 36).data; let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2]; return sum; });
  assert.ok(pixels > 0, 'o palco do espectador não pode estar preto');
  assert.equal(await b.locator('.toast', { hasText: 'não iniciou a reprodução' }).count(), 0);
});

test('bug da tela preta: mensagens de sinalização fora de ordem não impedem a conexão', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair({ aOptions: { delayDescriptions: 700 }, bOptions: { delayDescriptions: 700 } });
  await a.click('#shareButton');
  await waitFrames(b);
  assert.equal(await text(b, '#selfState'), 'Assistindo');
});

test('quem entra depois da transmissão começar também recebe a imagem', { skip, timeout: 60000 }, async () => {
  const a = await newUser('Origem'); const link = await createRoom(a);
  await a.click('#shareButton'); await waitFrames(a);
  const b = await newUser('destino', { link });
  await waitFrames(b);
  assert.equal(await text(b, '#peerState'), 'Transmitindo');
});

test('autoplay bloqueado: o vídeo continua visível e aparece "Ativar som"', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair({ bOptions: { blockSound: true } });
  await a.click('#shareButton'); await waitFrames(b);
  assert.equal(await b.evaluate(() => document.querySelector('#stage').muted), true);
  await b.waitForSelector('#soundButton', { state: 'visible' });
  assert.equal(await b.locator('#stageEmpty').isHidden(), true, 'o vídeo não pode ser escondido');
  assert.equal(await b.locator('.toast', { hasText: 'não iniciou a reprodução' }).count(), 0);
  await b.evaluate(() => { window.__allowSound = true; });
  await b.click('#soundButton');
  await b.waitForFunction(() => document.querySelector('#stage').muted === false && !document.querySelector('#stage').paused);
  assert.equal(await b.locator('#soundButton').isHidden(), true);
});

test('parar pelo controle nativo do navegador reseta a interface e avisa a outra pessoa', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair();
  await a.click('#shareButton'); await waitFrames(b);
  await a.evaluate(() => { const track = window.__displays[0].getVideoTracks()[0]; track.stop(); track.dispatchEvent(new Event('ended')); });
  await a.waitForFunction(() => document.querySelector('#shareButton').textContent.includes('Compartilhar tela'));
  assert.equal(await a.evaluate(() => document.querySelector('#stageShell').dataset.mode), 'empty');
  assert.equal(await text(a, '#selfState'), 'Na sala');
  await b.waitForFunction(() => document.querySelector('#stageShell').dataset.mode === 'empty');
  assert.equal(await text(b, '#peerState'), 'Na sala'); assert.match(await text(b, '#emptyTitle'), /Aguardando transmissão/);
  assert.equal(await b.evaluate(() => document.querySelector('#stage').srcObject), null);
  await a.click('#shareButton'); await waitFrames(b); // e dá para transmitir de novo
});

test('sair e voltar para a sala sem recarregar a página', { skip, timeout: 90000 }, async () => {
  const { a, b, link } = await connectedPair();
  await a.click('#shareButton'); await waitFrames(b);
  await b.click('#leaveRoomButton');
  await a.waitForFunction(() => document.querySelector('#peerName').textContent === 'Aguardando alguém');
  assert.equal(await b.evaluate(() => location.hash), '');
  await b.fill('#roomInput', link.split('room=')[1]); await b.click('#joinRoomButton');
  await waitFrames(b);
  assert.equal(await text(a, '#peerState'), 'Assistindo');
});

test('queda real da conexão com o servidor: reconecta sozinho e a imagem volta', { skip, timeout: 120000 }, async () => {
  const net = require('node:net');
  const sockets = new Set(); let accepting = true;
  const proxy = net.createServer(client => {
    if (!accepting) { client.destroy(); return; }
    const upstream = net.connect(port, '127.0.0.1'); sockets.add(client); sockets.add(upstream);
    client.pipe(upstream); upstream.pipe(client);
    for (const socket of [client, upstream]) { socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {}); }
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const proxyUrl = `http://127.0.0.1:${proxy.address().port}`;
  const a = await newUser('Origem'); const link = await createRoom(a);
  const b = await newUser('destino', { link: `${proxyUrl}/#room=${link.split('room=')[1]}` });
  await a.click('#shareButton'); await waitFrames(b);
  accepting = false; sockets.forEach(socket => socket.destroy()); // derruba a sinalização de quem assiste
  await b.waitForFunction(() => /Reconectando/.test(document.querySelector('#livePillText').textContent), null, { timeout: 20000 });
  await a.waitForFunction(() => document.querySelector('#peerName').textContent === 'Aguardando alguém', null, { timeout: 20000 });
  await wait(1500); accepting = true;
  await b.waitForFunction(() => document.querySelector('#livePillText').textContent === 'Assistindo', null, { timeout: 45000 });
  await waitFrames(b, 30000);
  assert.equal(await text(a, '#peerState'), 'Assistindo');
  sockets.forEach(socket => socket.destroy()); proxy.close();
});

test('parar de assistir e voltar a assistir', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair();
  await a.click('#shareButton'); await waitFrames(b);
  await dockClick(b, '#viewButton');
  await b.waitForFunction(() => document.querySelector('#stageShell').dataset.mode === 'empty');
  assert.match(await text(b, '#emptyTitle'), /parou de assistir/);
  assert.match(await text(b, '#viewButton'), /Voltar a assistir/);
  await dockClick(b, '#viewButton'); await waitFrames(b);
});

test('sala cheia: a terceira pessoa é recusada com mensagem clara', { skip, timeout: 60000 }, async () => {
  const { link } = await connectedPair();
  const c = await newUser('carol', { link });
  await c.waitForSelector('.toast', { state: 'visible' });
  assert.match(await text(c, '#toastRegion'), /Sala cheia/);
  assert.equal(await text(c, '#roomCode'), '——');
});

test('nome: pedido uma vez, salvo no navegador, trocado nas configurações e visto pelo outro', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair();
  await b.reload(); await b.waitForSelector('#appShell[data-locked="false"]');
  assert.equal(await b.locator('#nameGate').isHidden(), true, 'não pergunta o nome de novo');
  assert.equal(await text(b, '#currentUserName'), 'destino');
  await b.waitForFunction(() => document.querySelector('#peerName').textContent === 'Origem');
  await b.click('#editNameButton'); await b.fill('#settingsNameInput', 'Participante Novo'); await b.click('#settingsForm button[type=submit]');
  await a.waitForFunction(() => document.querySelector('#peerName').textContent === 'Participante Novo');
  assert.equal(await text(a, '#selfState') !== '', true);
  assert.equal(await text(a, '#memberSelfName'), 'Origem', 'cada navegador mantém o próprio nome');
});

test('criar sala várias vezes seguidas mantém uma sala e não exibe atividade', { skip, timeout: 60000 }, async () => {
  const a = await newUser('Origem');
  for (let i = 0; i < 5; i += 1) await a.click('#createRoomButton');
  await a.waitForFunction(() => document.querySelector('#roomStatus').textContent === 'Conectado à sala');
  assert.equal(await a.locator('#activityList').count(), 0);
  assert.equal(await a.locator('.activity-section').count(), 0);
  const rooms = await a.evaluate(() => document.querySelector('#roomLabel').textContent);
  assert.match(rooms, /^Sala [A-Z0-9]{6}$/);
});

test('sala fixa mantém o mesmo código depois de recarregar', { skip, timeout: 60000 }, async () => {
  const a = await newUser('Origem');
  await a.click('#fixedRoomButton');
  await a.waitForFunction(() => document.querySelector('#roomStatus').textContent === 'Conectado à sala');
  const first = await a.evaluate(() => document.querySelector('#roomLabel').textContent);
  assert.match(first, /^Sala [A-Z0-9]{6}$/);
  await a.reload();
  await a.waitForSelector('#appShell[data-locked="false"]');
  await a.click('#fixedRoomButton');
  await a.waitForFunction(() => document.querySelector('#roomStatus').textContent === 'Conectado à sala');
  const second = await a.evaluate(() => document.querySelector('#roomLabel').textContent);
  assert.equal(second, first);
});

test('gravar e baixar: gera um .webm com conteúdo', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair();
  await a.click('#shareButton'); await waitFrames(a); await waitFrames(b);
  await dockClick(a, '#recordButton');
  await a.waitForFunction(() => !document.querySelector('#recordingIndicator').hidden);
  await wait(3200);
  assert.notEqual(await text(a, '#timer'), '00:00:00');
  await dockClick(a, '#recordButton');
  await a.waitForFunction(() => !document.querySelector('#downloadButton').disabled);
  await a.mouse.move(440, 280);
  const [download] = await Promise.all([a.waitForEvent('download'), a.click('#downloadButton')]);
  assert.match(download.suggestedFilename(), /^zyz-\d{8}-\d{6}\.webm$/);
  const file = await download.path(); assert.ok(require('node:fs').statSync(file).size > 2000);
  await a.route('**/playback.webm', route => route.fulfill({ path:file, contentType:'video/webm' }));
  const playback = await a.evaluate(async () => {
    const player = document.createElement('video');
    player.muted = true;
    player.src = '/playback.webm';
    await player.play();
    await new Promise((resolve,reject) => { player.onended = resolve; player.onerror = reject; });
    return {duration:player.currentTime, audio:player.webkitAudioDecodedByteCount, width:player.videoWidth};
  });
  assert.ok(playback.duration > 1 && playback.audio > 0 && playback.width > 0,JSON.stringify(playback));
  await waitFrames(b);
  // quem assiste também consegue gravar o que está vendo
  await dockClick(b, '#recordButton'); await wait(1500); await dockClick(b, '#recordButton');
  await b.waitForFunction(() => !document.querySelector('#downloadButton').disabled);
});

test('controles flutuantes somem sem interação e voltam ao mover o mouse', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair();
  await a.click('#shareButton'); await waitFrames(b);
  await b.mouse.move(300, 300);
  await b.waitForFunction(() => document.querySelector('#stageShell').classList.contains('controls-hidden'), null, { timeout: 8000 });
  await b.mouse.move(520, 300);
  await b.waitForFunction(() => !document.querySelector('#stageShell').classList.contains('controls-hidden'));
  await b.waitForFunction(() => document.querySelector('#stageShell').classList.contains('controls-hidden'), null, { timeout: 8000 });
  await b.focus('#fullscreenButton'); await b.keyboard.press('Shift+Tab');
  await b.waitForFunction(() => !document.querySelector('#stageShell').classList.contains('controls-hidden'));
});

test('tela cheia real para quem assiste', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair();
  await a.click('#shareButton'); await waitFrames(b);
  await dockClick(b, '#fullscreenButton');
  await b.waitForFunction(() => document.fullscreenElement === document.querySelector('#stageShell') || document.querySelector('#stageShell').classList.contains('pseudo-fullscreen'));
  assert.equal(await b.evaluate(() => Boolean(document.fullscreenElement)), true, 'tela cheia nativa');
  await b.evaluate(() => document.exitFullscreen());
  await b.waitForFunction(() => !document.fullscreenElement);
});

test('celular: assiste com layout responsivo, palco 16:9 no topo e alvos de toque de 44px', { skip, timeout: 90000 }, async () => {
  const a = await newUser('Origem'); const link = await createRoom(a);
  const m = await newUser('Celular', { link, viewport: { width: 390, height: 844 }, mobile: true });
  await m.waitForFunction(() => document.querySelector('#peerName').textContent === 'Origem');
  assert.equal(await m.locator('#shareButton').isHidden(), false, 'o botão deve explicar o suporte do navegador móvel'); assert.equal(await m.locator('#micButton').isHidden(), true);
  assert.match(await text(m, '#emptySubtitle'), /só assiste|assistir/i);
  await m.click('#shareButton');
  await m.waitForFunction(() => /compartilhar a tela|navegador móvel|Android|iPhone/i.test(document.querySelector('#toastRegion').textContent));
  await a.click('#shareButton'); await waitFrames(m);
  const stage = await m.locator('#stageShell').boundingBox();
  assert.ok(Math.abs(stage.width / stage.height - 16 / 9) < 0.03, `proporção ${stage.width / stage.height}`);
  assert.ok(stage.y < 120, 'palco no topo');
  assert.equal(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'sem rolagem lateral');
  await m.mouse.move(100, 100);
  const small = await m.evaluate(() => [...document.querySelectorAll('#dock button, .channel-header button, #roomChip')].filter(el => !el.hidden && el.offsetParent).map(el => { const r = el.getBoundingClientRect(); return `${el.id}:${Math.round(r.width)}x${Math.round(r.height)}`; }).filter(item => { const [w, h] = item.split(':')[1].split('x').map(Number); return w < 44 || h < 44; }));
  assert.deepEqual(small, [], 'alvos de toque menores que 44px');
  await m.tap('#stage'); await m.tap('#fullscreenButton');
  await m.waitForFunction(() => document.fullscreenElement || document.querySelector('#stageShell').classList.contains('pseudo-fullscreen'));
  await m.tap('#stage'); await m.tap('#fullscreenButton');
  await m.waitForFunction(() => !document.fullscreenElement && !document.querySelector('#stageShell').classList.contains('pseudo-fullscreen'));
  await m.tap('#membersToggleButton'); await m.waitForSelector('#membersPanel', { state: 'visible' });
  assert.equal(await text(m, '#peerState'), 'Transmitindo');
});

test('picture-in-picture só aparece se o navegador suporta', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair();
  await a.click('#shareButton'); await waitFrames(b);
  const supported = await b.evaluate(() => Boolean(document.pictureInPictureEnabled && typeof document.querySelector('#stage').requestPictureInPicture === 'function'));
  assert.equal(await b.locator('#pipButton').isVisible(), supported);
});

test('conexão antiga é ignorada: trocar de sala e voltar rápido não deixa lixo nem erro', { skip, timeout: 90000 }, async () => {
  const { a, b, link } = await connectedPair();
  await a.click('#shareButton'); await waitFrames(b);
  const code = link.split('room=')[1];
  for (let i = 0; i < 3; i += 1) { await b.click('#leaveRoomButton'); await b.fill('#roomInput', code); await b.click('#joinRoomButton'); }
  await waitFrames(b, 30000);
  assert.equal(await b.evaluate(() => document.querySelectorAll('video').length), 1);
  assert.equal(await text(a, '#peerState'), 'Assistindo');
});

test('microfone e áudio do sistema alternam durante a transmissão sem derrubá-la', { skip, timeout: 60000 }, async () => {
  const { a, b } = await connectedPair();
  await a.click('#shareButton'); await waitFrames(b);
  await dockClick(a, '#micButton'); await a.waitForFunction(() => document.querySelector('#micButton').getAttribute('aria-pressed') === 'true');
  assert.match(await text(a, '#audioMetric'), /mic|Microfone/i);
  await dockClick(a, '#micButton'); await a.waitForFunction(() => document.querySelector('#micButton').getAttribute('aria-pressed') === 'false');
  await dockClick(a, '#systemAudioButton'); assert.equal(await a.getAttribute('#systemAudioButton', 'aria-pressed'), 'false');
  await wait(800); assert.equal(await b.evaluate(() => !document.querySelector('#stage').paused), true);
});

test('qualidade e fps mudam as restrições reais da captura', { skip, timeout: 60000 }, async () => {
  const a = await newUser('Origem');
  await a.click('#qualityOptions button[data-quality="720"]'); await a.click('#fpsOptions button[data-fps="30"]');
  await a.click('#shareButton'); await waitFrames(a);
  const settings = await a.evaluate(() => { const s = window.__displays[0].getVideoTracks()[0].getSettings(); return { w: s.width, h: s.height, fps: Math.round(s.frameRate) }; });
  assert.ok(settings.h <= 720 && settings.fps <= 30, JSON.stringify(settings));
  await a.reload(); await a.waitForSelector('#appShell[data-locked="false"]');
  assert.equal(await a.getAttribute('#qualityOptions button[data-quality="720"]', 'aria-pressed'), 'true');
  assert.equal(await a.getAttribute('#fpsOptions button[data-fps="30"]', 'aria-pressed'), 'true');
});

test('captura cancelada ou negada mostra aviso em português e destrava a interface', { skip, timeout: 60000 }, async () => {
  const a = await newUser('Origem');
  await a.evaluate(() => { navigator.mediaDevices.getDisplayMedia = async () => { throw new DOMException('negado', 'NotAllowedError'); }; });
  await a.click('#shareButton');
  await a.waitForSelector('.toast.error');
  assert.match(await text(a, '#toastRegion'), /cancelado/i);
  assert.equal(await a.locator('#shareButton').isEnabled(), true);
  assert.match(await text(a, '#shareButton'), /Compartilhar tela/);
});

test('permissão tardia após cancelar não abre captura nem entra na próxima sala', {skip}, async () => {
  const p = await newUser('Fonte');
  await createRoom(p);
  await p.evaluate(() => {
    const canvas = document.createElement('canvas');
    window.late = canvas.captureStream(10);
    navigator.mediaDevices.getDisplayMedia = () => new Promise(resolve => { window.grant = () => resolve(window.late); });
  });
  await p.click('#shareButton');
  await p.click('#shareButton');
  await p.click('#leaveRoomButton');
  await p.evaluate(() => window.grant());
  await p.waitForFunction(() => window.late.getTracks().every(t => t.readyState === 'ended'));
  assert.equal(await p.evaluate(() => document.querySelector('#stage').srcObject), null);
});

test('nove combinações aplicadas ao vivo mantêm o palco e o teto de captura', {skip,timeout:90000}, async () => {
  const {a,b} = await connectedPair();
  await a.click('#shareButton'); await waitFrames(b);
  await b.evaluate(() => { window.player = document.querySelector('#stage'); });
  for (const q of [480,720,1080]) for (const fps of [15,30,60]) {
    await a.click('#qualityOptions [data-quality="'+q+'"]');
    await a.click('#fpsOptions [data-fps="'+fps+'"]');
    await a.waitForFunction(([q,fps]) => {
      const t=window.__displays[0].getVideoTracks()[0], c=t.getConstraints(), s=t.getSettings();
      return c.height?.max===q && c.frameRate?.max===fps && s.height<=q && s.frameRate<=fps;
    },[q,fps]);
    // Aguarde quadros novos no receptor. O capturador pode voltar ao tamanho nativo após aceitar o limite.
    await b.evaluate(q => new Promise(resolve => {
      let consecutive = 0;
      function check(time,frame) {
        consecutive = frame.height <= q ? consecutive + 1 : 0;
        if (consecutive >= 12) resolve();
        else window.player.requestVideoFrameCallback(check);
      }
      window.player.requestVideoFrameCallback(check);
    }),q);
    assert.equal(await b.evaluate(() => window.player===document.querySelector('#stage') && !window.player.paused), true);
  }
});

test('10 ciclos encerram todas as faixas, limpam o receptor e permitem inverter o envio', {skip,timeout:150000}, async () => {
  const {a,b}=await connectedPair();
  await a.evaluate(() => {
    window.mixers=[];
    window.AudioContext=class extends AudioContext { constructor(...args){ super(...args); window.mixers.push(this); } };
  });
  for (let i=0;i<10;i++) {
    await dockClick(a,'#shareButton'); await waitFrames(b);
    await a.waitForFunction(()=>document.querySelector('#stage').currentTime>2);
    await dockClick(a,'#shareButton');
    await b.waitForFunction(()=>!document.querySelector('#stage').srcObject);
    assert.equal(await a.evaluate(()=>window.__displays.every(s=>s.getTracks().every(t=>t.readyState==='ended')) &&
      window.mixers.every(m=>m.state==='closed')),true);
    assert.equal(await text(b,'#resolutionMetric'),'—');
  }
  await dockClick(b,'#shareButton'); await waitFrames(a);
  assert.equal(await a.getAttribute('#stageShell','data-mode'),'remote');
  await dockClick(b,'#shareButton');
  await a.waitForFunction(()=>!document.querySelector('#stage').srcObject);
});

test('controle de microfone antes da captura e ausência de áudio de sistema', {skip}, async () => {
  const p=await newUser('Teste');
  await p.click('#micButton');
  assert.equal(await p.isChecked('#microphoneToggle'),true);
  assert.equal(await p.getAttribute('#micButton','aria-pressed'),'true');
  await p.click('#micButton');
  await p.evaluate(()=>{
    const get=navigator.mediaDevices.getDisplayMedia;
    navigator.mediaDevices.getDisplayMedia=options=>get({...options,audio:false});
    navigator.mediaDevices.getUserMedia=()=>{throw new Error('microfone não solicitado');};
  });
  await p.click('#shareButton'); await waitFrames(p);
  assert.equal(await text(p,'#audioMetric'),'Desligado');
  assert.match(await text(p,'#toastRegion'),/não enviou áudio/);
});

test('convite copiado, entrada por código e encerramento ao mudar de sala', {skip}, async () => {
  const a=await newUser('Primeiro'), b=await newUser('Segundo');
  await a.context().grantPermissions(['clipboard-read','clipboard-write']);
  await a.click('#inviteFriendButton');
  await a.waitForFunction(()=>document.querySelector('#roomStatus').textContent==='Conectado à sala');
  await a.click('#copyInviteButton');
  const link=await a.inputValue('#inviteLink');
  await a.waitForFunction(async link=>await navigator.clipboard.readText()===link,link);
  await b.fill('#roomInput',link.split('room=')[1]); await b.click('#joinRoomButton');
  await a.waitForFunction(()=>document.querySelector('#peerName').textContent==='Segundo');
  await a.click('#shareButton'); await waitFrames(b);
  await a.click('#fixedRoomButton');
  await b.waitForFunction(()=>!document.querySelector('#stage').srcObject);
  assert.equal(await a.evaluate(()=>window.__displays[0].getTracks().every(t=>t.readyState==='ended')),true);
});

test('vinte ciclos de criar, entrar e sair sem duplicar membros', {skip,timeout:120000}, async () => {
  const a=await newUser('Sala'), b=await newUser('Convidado');
  for (let i=0;i<20;i++) {
    const url=await createRoom(a);
    await b.fill('#roomInput',url.split('room=')[1]);
    await b.click('#joinRoomButton');
    await a.waitForFunction(()=>document.querySelector('#peerName').textContent==='Convidado');
    assert.match(await text(a,'#membersTitle'),/2/);
    await b.click('#leaveRoomButton');
    await a.waitForFunction(()=>document.querySelector('#peerName').textContent==='Aguardando alguém');
    await a.click('#leaveRoomButton');
    await a.waitForFunction(()=>!location.hash);
  }
});

test('três gravações, interrupção da tela e falha ao iniciar download preservam arquivos', {skip,timeout:90000}, async () => {
  const p=await newUser('Estúdio');
  await p.click('#shareButton'); await waitFrames(p);
  for (let i=0;i<3;i++) {
    await dockClick(p,'#recordButton');
    await p.waitForFunction(()=>document.querySelector('#timer').textContent!=='00:00:00');
    await dockClick(p, i===2?'#shareButton':'#recordButton');
    await p.waitForFunction(n=>Number(document.querySelector('#recordingsCount').textContent)===n,i+1);
    const [download]=await Promise.all([p.waitForEvent('download'),dockClick(p,'#downloadButton')]);
    assert.ok(require('node:fs').statSync(await download.path()).size>1000);
  }
  await p.evaluate(()=>{ URL.createObjectURL=()=>{throw new DOMException('Sem espaço','QuotaExceededError');}; });
  await p.click('#downloadButton');
  await p.waitForSelector('.toast.error');
  await p.click('#recordingsChannel');
  assert.equal(await p.locator('.recording-row').count(),3);
  await p.click('#recordingsClose');
  await p.click('#stageChannel');
});

test('permissão de microfone negada e retorno atrasado ao parar preservam privacidade', {skip}, async () => {
  const p=await newUser('Origem');
  await p.click('#shareButton'); await waitFrames(p);
  await p.evaluate(()=>{ navigator.mediaDevices.getUserMedia=async()=>{ throw new DOMException('Negado','NotAllowedError'); }; });
  await dockClick(p,'#micButton');
  await p.waitForFunction(()=>document.querySelector('#toastRegion').textContent.includes('microfone'));
  assert.equal(await p.isChecked('#microphoneToggle'),false);
  await p.evaluate(()=>{
    const ctx=new AudioContext();
    window.lateMic=ctx.createMediaStreamDestination().stream;
    navigator.mediaDevices.getUserMedia=()=>new Promise(resolve=>{window.finishMic=()=>resolve(window.lateMic);});
  });
  await dockClick(p,'#micButton');
  await dockClick(p,'#shareButton');
  await p.evaluate(()=>window.finishMic());
  await p.waitForFunction(()=>window.lateMic.getTracks().every(t=>t.readyState==='ended'));
  assert.equal(await p.isChecked('#microphoneToggle'),false);
});

test('nenhum erro ou aviso no console durante toda a suíte', { skip }, () => {
  assert.deepEqual(consoleProblems, []);
});
