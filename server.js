'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { cleanRoom, isValidRoom, cleanClientId, cleanName } = require('./lib.js');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const ROOM_LIMIT = 2;
const HEARTBEAT_MS = 15000;
const MAX_BODY_BYTES = 64 * 1024;
const RATE_CAPACITY = 300;
const RATE_REFILL_PER_SECOND = 150;
const MESSAGE_TYPES = new Set(['description', 'candidate', 'presence']);
const PEER_STATES = new Set(['idle', 'sharing', 'watching']);

// Somente estes arquivos são públicos. Nada de .git, server.js, testes ou package.json.
const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/lib.js', ['lib.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/zyz-icon.svg', ['zyz-icon.svg', 'image/svg+xml']],
  ['/zyz-logo.svg', ['zyz-logo.svg', 'image/svg+xml']],
  ['/noise.png', ['noise.png', 'image/png']]
]);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'display-capture=(self), microphone=(self), fullscreen=(self), picture-in-picture=(self)',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

const rooms = new Map();

function describe(client) { return { id: client.id, name: client.name, role: client.role, state: client.state, audio: client.audio }; }
function sendEvent(client, payload) {
  if (!client || client.res.writableEnded || client.res.destroyed) return;
  try { client.res.write(`data: ${JSON.stringify(payload)}\n\n`); } catch { /* conexão já caiu; o evento 'close' remove o cliente */ }
}
function peersOf(room, clientId) { return [...(rooms.get(room) || new Map()).values()].filter(client => client.id !== clientId); }

function removeClient(client, { replaced = false } = {}) {
  const members = rooms.get(client.room);
  if (!members || members.get(client.id) !== client) return;
  members.delete(client.id);
  client.replaced = replaced;
  if (replaced && !client.res.writableEnded) client.res.end();
  peersOf(client.room, client.id).forEach(peer => sendEvent(peer, { type: 'peer-left', id: client.id }));
  if (members.size === 0) rooms.delete(client.room);
}

function openStream(res) {
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 2000\n: connected\n\n');
}

function joinClient(req, res, query) {
  const room = cleanRoom(query.get('room'));
  const clientId = cleanClientId(query.get('clientId'));
  const role = query.get('role') === 'host' ? 'host' : 'guest';
  const name = cleanName(query.get('name'));
  if (!isValidRoom(room) || !clientId) { res.writeHead(400, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Sala inválida'); }

  const members = rooms.get(room) || new Map();
  const existing = members.get(clientId);
  if (!existing && members.size >= ROOM_LIMIT) {
    openStream(res);
    sendEvent({ res }, { type: 'error', code: 'room-full', message: 'Sala cheia. Só duas pessoas podem entrar por enquanto.' });
    return res.end();
  }
  if (existing) removeClient(existing, { replaced: true }); // reconexão do mesmo navegador: troca a conexão antiga

  openStream(res);
  const current = rooms.get(room) || new Map();
  const client = { id: clientId, room, role, name, state: 'idle', audio: false, res, tokens: RATE_CAPACITY, refilledAt: Date.now(), replaced: false };
  current.set(clientId, client);
  rooms.set(room, current);
  sendEvent(client, { type: 'joined', roomId: room, role, name, members: current.size, clientId });

  const [peer] = peersOf(room, clientId);
  if (peer) {
    const pair = crypto.randomBytes(5).toString('hex'); // identifica ESTA conexão; mensagens de pares antigos são ignoradas
    sendEvent(peer, { type: 'peer-joined', pair, peer: describe(client), role: client.role, name: client.name });
    sendEvent(client, { type: 'peer-present', pair, peer: describe(peer), role: peer.role, name: peer.name });
  }
  res.on('close', () => removeClient(client));
}

function takeToken(client) {
  const now = Date.now();
  client.tokens = Math.min(RATE_CAPACITY, client.tokens + ((now - client.refilledAt) / 1000) * RATE_REFILL_PER_SECOND);
  client.refilledAt = now;
  if (client.tokens < 1) return false;
  client.tokens -= 1;
  return true;
}

function relayMessage(res, body) {
  const room = cleanRoom(body && body.roomId);
  const senderId = cleanClientId(body && body.clientId);
  const sender = rooms.get(room)?.get(senderId);
  if (!sender) { res.writeHead(404, SECURITY_HEADERS); return res.end('Cliente não encontrado'); }
  if (!takeToken(sender)) { res.writeHead(429, SECURITY_HEADERS); return res.end('Muitas mensagens'); }
  let message = body.message;
  if (!message || typeof message !== 'object' || !MESSAGE_TYPES.has(message.type)) { res.writeHead(400, SECURITY_HEADERS); return res.end('Mensagem inválida'); }
  if (message.type === 'presence') {
    if (typeof message.name === 'string') sender.name = cleanName(message.name);
    if (PEER_STATES.has(message.state)) sender.state = message.state;
    sender.audio = Boolean(message.audio);
    message = { type: 'presence', name: sender.name, state: sender.state, audio: sender.audio };
  }
  peersOf(room, senderId).forEach(peer => sendEvent(peer, { ...message, from: sender.id }));
  res.writeHead(204, SECURITY_HEADERS);
  res.end();
}

function rtcConfig() {
  const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
  const urls = process.env.TURN_URLS || process.env.TURN_URL;
  if (urls) {
    iceServers.push({
      urls: urls.split(',').map(value => value.trim()).filter(Boolean),
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || ''
    });
  }
  return { iceServers };
}

function serveStatic(req, res) {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (pathname === '/zyz.apk' && ['GET','HEAD'].includes(req.method)) {
    const file = path.join(ROOT, 'downloads', 'zyz-1.2.apk');
    return fs.stat(file, (error, stat) => {
      if (error) { res.writeHead(404, SECURITY_HEADERS); return res.end('Instalador indisponível'); }
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type':'application/vnd.android.package-archive',
        'Content-Disposition':'attachment; filename="zyz-1.2.apk"', 'Content-Length':stat.size, 'Cache-Control':'no-cache' });
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(file);
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      stream.pipe(res);
    });
  }
  const entry = STATIC_FILES.get(pathname);
  if (!entry || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
  fs.readFile(path.join(ROOT, entry[0]), (error, data) => {
    if (error) { res.writeHead(500, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Erro ao ler o arquivo'); }
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': entry[1], 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

function readJson(req, res, callback) {
  let size = 0; const chunks = [];
  req.on('data', chunk => {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) { res.writeHead(413, SECURITY_HEADERS); res.end('Mensagem grande demais'); req.destroy(); return; }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (res.writableEnded) return;
    try { callback(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
    catch { res.writeHead(400, SECURITY_HEADERS); res.end('JSON inválido'); }
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/healthz') { res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('ok'); }
  if (url.pathname === '/config' && req.method === 'GET') { res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(rtcConfig())); }
  if (url.pathname === '/signal' && req.method === 'GET') return joinClient(req, res, url.searchParams);
  if (url.pathname === '/signal' && req.method === 'POST') return readJson(req, res, body => relayMessage(res, body));
  serveStatic(req, res);
});

// Mantém as conexões SSE vivas atrás de proxies (como o do Render), que fecham conexões ociosas.
const heartbeat = setInterval(() => {
  rooms.forEach(members => members.forEach(client => { try { client.res.write(': ping\n\n'); } catch { /* removido no close */ } }));
}, HEARTBEAT_MS);
heartbeat.unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`zyz rodando em http://localhost:${PORT}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { clearInterval(heartbeat); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 1500).unref(); });
}

module.exports = { server, rooms, rtcConfig };
