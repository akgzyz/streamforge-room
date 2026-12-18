const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const port = 45679;
const baseUrl = `http://127.0.0.1:${port}`;
let serverProcess;
const streams = [];

function wait(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function waitForServer() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/healthz`);
      if (response.ok && (await response.text()) === 'ok') return;
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
    await wait(50);
  }
  throw new Error('O servidor de teste não iniciou a tempo.');
}

function parseEvent(buffer) {
  const separator = buffer.indexOf('\n\n');
  if (separator < 0) return null;
  const block = buffer.slice(0, separator);
  const data = block.split('\n').find(line => line.startsWith('data: '));
  return { event: data ? JSON.parse(data.slice(6)) : null, rest: buffer.slice(separator + 2) };
}

async function connectSignal(room, role, name, clientId) {
  const controller = new AbortController();
  const endpoint = new URL('/signal', baseUrl);
  endpoint.searchParams.set('room', room);
  endpoint.searchParams.set('role', role);
  endpoint.searchParams.set('name', name);
  endpoint.searchParams.set('clientId', clientId);
  const response = await fetch(endpoint, { headers: { Accept: 'text/event-stream' }, signal: controller.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  streams.push({ controller, reader });
  let buffer = '';
  return {
    close() { controller.abort(); },
    async next() {
      while (true) {
        const parsed = parseEvent(buffer);
        if (parsed) { buffer = parsed.rest; if (parsed.event) return parsed.event; continue; }
        const chunk = await reader.read();
        if (chunk.done) throw new Error('A conexão SSE fechou antes do evento esperado.');
        buffer += Buffer.from(chunk.value).toString('utf8');
      }
    }
  };
}

test.before(async () => {
  serverProcess = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  await waitForServer();
});

test.after(async () => {
  for (const stream of streams) stream.controller.abort();
  await wait(25);
  serverProcess.kill();
});

test('serve os arquivos do zyz e a configuração WebRTC', async () => {
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  const pageText = await page.text();
  assert.match(pageText, /<title>zyz — Sala de transmissão<\/title>/);
  assert.match(pageText, /id="viewButton"/);

  const icon = await fetch(`${baseUrl}/zyz-icon.svg`);
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get('content-type'), /image\/svg\+xml/);

  const config = await fetch(`${baseUrl}/config`);
  assert.equal(config.status, 200);
  assert.ok((await config.json()).iceServers.length >= 1);

  const app = await fetch(`${baseUrl}/app.js`);
  assert.equal(app.status, 200);
  const appText = await app.text();
  assert.match(appText, /function scheduleReconnect/);
  assert.match(appText, /function stopViewing/);
});

test('propaga os nomes da sala e notifica quando um membro sai', async () => {
  const room = `TEST${Date.now().toString(36).toUpperCase()}`;
  const host = await connectSignal(room, 'host', 'Ruan', 'host-test');
  assert.deepEqual(await host.next(), { type: 'joined', roomId: room, role: 'host', name: 'Ruan', members: 1 });

  const guest = await connectSignal(room, 'guest', 'Amigo', 'guest-test');
  assert.deepEqual(await guest.next(), { type: 'joined', roomId: room, role: 'guest', name: 'Amigo', members: 2 });
  assert.deepEqual(await host.next(), { type: 'peer-joined', role: 'guest', name: 'Amigo' });
  assert.deepEqual(await guest.next(), { type: 'peer-present', role: 'host', name: 'Ruan' });

  guest.close();
  assert.deepEqual(await host.next(), { type: 'peer-left' });
  host.close();
});

test('recusa o terceiro membro da mesma sala', async () => {
  const room = `FULL${Date.now().toString(36).toUpperCase()}`;
  const host = await connectSignal(room, 'host', 'Ruan', 'full-host');
  await host.next();
  const guest = await connectSignal(room, 'guest', 'Amigo', 'full-guest');
  await guest.next();
  await host.next();
  await guest.next();

  const third = await fetch(`${baseUrl}/signal?room=${room}&role=guest&name=Outro&clientId=full-third`, { headers: { Accept: 'text/event-stream' } });
  assert.equal(third.status, 409);
  host.close(); guest.close();
});
