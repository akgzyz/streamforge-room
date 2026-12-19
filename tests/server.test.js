const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const port = 45679;
const baseUrl = `http://127.0.0.1:${port}`;
let serverProcess;
const streams = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForServer() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try { const response = await fetch(`${baseUrl}/healthz`); if (response.ok && (await response.text()) === 'ok') return; }
    catch (error) { if (!(error instanceof TypeError)) throw error; }
    await wait(50);
  }
  throw new Error('O servidor de teste não iniciou a tempo.');
}

async function connectSignal(room, role, name, clientId) {
  const controller = new AbortController();
  const endpoint = new URL('/signal', baseUrl);
  Object.entries({ room, role, name, clientId }).forEach(([key, value]) => endpoint.searchParams.set(key, value));
  const response = await fetch(endpoint, { headers: { Accept: 'text/event-stream' }, signal: controller.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  streams.push({ controller });
  let buffer = '';
  return {
    close() { controller.abort(); },
    async next(timeout = 4000) {
      const deadline = Date.now() + timeout;
      while (true) {
        const separator = buffer.indexOf('\n\n');
        if (separator >= 0) {
          const block = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
          const data = block.split('\n').find(line => line.startsWith('data: '));
          if (data) return JSON.parse(data.slice(6));
          continue;
        }
        const chunk = await Promise.race([reader.read(), wait(Math.max(1, deadline - Date.now())).then(() => 'timeout')]);
        if (chunk === 'timeout') throw new Error('Tempo esgotado esperando um evento SSE.');
        if (chunk.done) throw new Error('A conexão SSE fechou antes do evento esperado.');
        buffer += Buffer.from(chunk.value).toString('utf8');
      }
    }
  };
}
async function post(room, clientId, message) {
  return fetch(`${baseUrl}/signal`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId: room, clientId, message }) });
}
const uniqueRoom = prefix => `${prefix}${Date.now().toString(36).toUpperCase()}`.slice(0, 12);

test.before(async () => {
  serverProcess = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  await waitForServer();
});
test.after(async () => { streams.forEach(stream => stream.controller.abort()); await wait(25); serverProcess.kill(); });

test('serve só os arquivos públicos, com cabeçalhos de segurança', async () => {
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  const html = await page.text();
  assert.match(html, /<title>zyz<\/title>/);
  assert.doesNotMatch(html, /StreamForge|ZyzStage|Apenas Zyz/i);
  for (const file of ['/app.js', '/lib.js', '/styles.css', '/zyz-icon.svg', '/zyz-logo.svg', '/noise.png']) assert.equal((await fetch(`${baseUrl}${file}`)).status, 200, file);
  assert.match((await fetch(`${baseUrl}/zyz-icon.svg`)).headers.get('content-type'), /image\/svg\+xml/);
  assert.match((await fetch(`${baseUrl}/noise.png`)).headers.get('content-type'), /image\/png/);
});

test('instalador servido por GET e HEAD é o APK assinado desta versão', async () => {
  const fs = require('node:fs');
  const file = require('node:path').join(__dirname,'..','downloads','zyz-1.2.apk');
  const header = await fetch(baseUrl+'/zyz.apk',{method:'HEAD'});
  assert.equal(header.status,200);
  assert.equal(header.headers.get('content-type'),'application/vnd.android.package-archive');
  assert.equal(Number(header.headers.get('content-length')),fs.statSync(file).size);
  const digest = async stream => {
    const hash = require('node:crypto').createHash('sha256');
    for await (const chunk of stream) hash.update(chunk);
    return hash.digest('hex');
  };
  const result = await fetch(baseUrl+'/zyz.apk');
  assert.equal(await digest(result.body),await digest(fs.createReadStream(file)));
});

test('NÃO expõe .git, server.js, package.json nem testes', async () => {
  for (const file of ['/.git/config', '/.git/HEAD', '/server.js', '/package.json', '/tests/server.test.js', '/render.yaml', '/README.md']) {
    assert.equal((await fetch(`${baseUrl}${file}`)).status, 404, file);
  }
  const traversal = await fetch(`${baseUrl}/..%2f..%2fetc/passwd`);
  assert.equal(traversal.status, 404);
});

test('/config entrega STUN e só inclui TURN quando configurado por variável de ambiente', async () => {
  const config = await (await fetch(`${baseUrl}/config`)).json();
  assert.ok(config.iceServers.length >= 1);
  assert.ok(config.iceServers.every(server => !JSON.stringify(server).includes('turn:')));
  const { rtcConfig } = require('../server.js');
  process.env.TURN_URLS = 'turn:turn.exemplo.com:3478, turns:turn.exemplo.com:5349'; process.env.TURN_USERNAME = 'u'; process.env.TURN_CREDENTIAL = 'c';
  const withTurn = rtcConfig(); delete process.env.TURN_URLS; delete process.env.TURN_USERNAME; delete process.env.TURN_CREDENTIAL;
  const turn = withTurn.iceServers.find(server => Array.isArray(server.urls) && server.urls[0].startsWith('turn:'));
  assert.deepEqual(turn.urls, ['turn:turn.exemplo.com:3478', 'turns:turn.exemplo.com:5349']); assert.equal(turn.username, 'u'); assert.equal(turn.credential, 'c');
});

test('pareia as duas pessoas com um identificador de conexão e propaga nomes e estados', async () => {
  const room = uniqueRoom('PAIR');
  const host = await connectSignal(room, 'host', 'Origem', 'host-1');
  const joined = await host.next();
  assert.equal(joined.type, 'joined'); assert.equal(joined.roomId, room); assert.equal(joined.members, 1);

  const guest = await connectSignal(room, 'guest', 'Amigo', 'guest-1');
  assert.equal((await guest.next()).type, 'joined');
  const hostSees = await host.next(); const guestSees = await guest.next();
  assert.equal(hostSees.type, 'peer-joined'); assert.equal(guestSees.type, 'peer-present');
  assert.equal(hostSees.pair, guestSees.pair); assert.match(hostSees.pair, /^[0-9a-f]{10}$/);
  assert.equal(hostSees.peer.name, 'Amigo'); assert.equal(guestSees.peer.name, 'Origem'); assert.equal(guestSees.peer.id, 'host-1');

  assert.equal((await post(room, 'host-1', { type: 'presence', name: 'Origem M', state: 'sharing', audio: true })).status, 204);
  assert.deepEqual(await guest.next(), { type: 'presence', name: 'Origem M', state: 'sharing', audio: true, from: 'host-1' });
  guest.close();
  assert.deepEqual(await host.next(), { type: 'peer-left', id: 'guest-1' });
  host.close();
});

test('mantém a ordem das mensagens e acrescenta quem enviou', async () => {
  const room = uniqueRoom('ORDR');
  const a = await connectSignal(room, 'host', 'A', 'order-a'); await a.next();
  const b = await connectSignal(room, 'guest', 'B', 'order-b'); await b.next(); await a.next(); const present = await b.next();
  for (const [index, type] of ['description', 'candidate', 'candidate'].entries()) {
    const message = type === 'description' ? { type, pair: present.pair, description: { type: 'offer', sdp: 'x' } } : { type, pair: present.pair, candidate: { candidate: `c${index}` } };
    assert.equal((await post(room, 'order-a', message)).status, 204);
  }
  const received = [await b.next(), await b.next(), await b.next()];
  assert.deepEqual(received.map(event => event.type), ['description', 'candidate', 'candidate']);
  assert.ok(received.every(event => event.from === 'order-a' && event.pair === present.pair));
  a.close(); b.close();
});

test('reconexão com o mesmo clientId troca a conexão antiga e refaz o par', async () => {
  const room = uniqueRoom('REJN');
  const host = await connectSignal(room, 'host', 'Origem', 'rejoin-host'); await host.next();
  const guest = await connectSignal(room, 'guest', 'Amigo', 'rejoin-guest'); await guest.next(); const first = await host.next(); await guest.next();
  const again = await connectSignal(room, 'guest', 'Amigo', 'rejoin-guest');
  assert.equal((await again.next()).type, 'joined');
  assert.equal((await host.next()).type, 'peer-left');
  const second = await host.next();
  assert.equal(second.type, 'peer-joined'); assert.notEqual(second.pair, first.pair);
  host.close(); again.close();
});

test('a terceira pessoa recebe o erro "sala cheia" e não derruba ninguém', async () => {
  const room = uniqueRoom('FULL');
  const host = await connectSignal(room, 'host', 'Origem', 'full-host'); await host.next();
  const guest = await connectSignal(room, 'guest', 'Amigo', 'full-guest'); await guest.next(); await host.next(); await guest.next();
  const third = await connectSignal(room, 'guest', 'Outro', 'full-third');
  const error = await third.next();
  assert.equal(error.type, 'error'); assert.equal(error.code, 'room-full');
  assert.equal((await post(room, 'full-host', { type: 'presence', name: 'Origem', state: 'idle' })).status, 204);
  assert.equal((await guest.next()).type, 'presence');
  host.close(); guest.close(); third.close();
});

test('rejeita cliente desconhecido, tipo inválido, JSON ruim e mensagem enorme', async () => {
  const room = uniqueRoom('BADM');
  const host = await connectSignal(room, 'host', 'Origem', 'bad-host'); await host.next();
  assert.equal((await post(room, 'ninguem', { type: 'presence' })).status, 404);
  assert.equal((await post(room, 'bad-host', { type: 'eval', code: 'x' })).status, 400);
  const broken = await fetch(`${baseUrl}/signal`, { method: 'POST', body: '{nope' }); assert.equal(broken.status, 400);
  const huge = await fetch(`${baseUrl}/signal`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId: room, clientId: 'bad-host', message: { type: 'candidate', pad: 'x'.repeat(70 * 1024) } }) });
  assert.equal(huge.status, 413);
  const invalidRoom = await fetch(`${baseUrl}/signal?room=ab&clientId=x`, { headers: { Accept: 'text/event-stream' } }); assert.equal(invalidRoom.status, 400);
  host.close();
});
