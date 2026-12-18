const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const ASSET_ROOT = fs.existsSync(path.join(ROOT, 'index.html')) ? ROOT : path.join(ROOT, 'outputs');
const rooms = new Map();
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };

function cleanRoom(value) { return String(value || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12); }
function cleanName(value) { const name = String(value || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24); return name || 'Pessoa na sala'; }
function sendEvent(client, payload) { if (!client || client.res.writableEnded) return; client.res.write(`data: ${JSON.stringify(payload)}\n\n`); }
function otherClients(room, clientId) { return [...(rooms.get(room) || new Map()).values()].filter(client => client.id !== clientId); }
function removeClient(client) { if (!client?.room) return; const members = rooms.get(client.room); if (!members || members.get(client.id) !== client) return; members.delete(client.id); otherClients(client.room, client.id).forEach(peer => sendEvent(peer, { type: 'peer-left' })); if (members.size === 0) rooms.delete(client.room); }
function joinClient(req, res, query) {
  const room = cleanRoom(query.get('room')); const clientId = String(query.get('clientId') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40); const role = query.get('role') === 'host' ? 'host' : 'guest'; const name = cleanName(query.get('name'));
  if (!room || !clientId) { res.writeHead(400); return res.end('Sala inválida'); }
  const members = rooms.get(room) || new Map(); if (members.size >= 2) { res.writeHead(409); return res.end('Sala cheia'); }
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }); res.write(': connected\n\n');
  const client = { id: clientId, room, role, name, res }; members.set(clientId, client); rooms.set(room, members); sendEvent(client, { type: 'joined', roomId: room, role, name, members: members.size });
  otherClients(room, clientId).forEach(peer => { sendEvent(peer, { type: 'peer-joined', role, name }); sendEvent(client, { type: 'peer-present', role: peer.role, name: peer.name }); });
  req.on('close', () => removeClient(client));
}
function relayMessage(req, res, body) { const room = cleanRoom(body.roomId); const members = rooms.get(room); const senderId = String(body.clientId || ''); if (!members?.has(senderId)) { res.writeHead(404); return res.end('Cliente não encontrado'); } otherClients(room, senderId).forEach(peer => sendEvent(peer, body.message)); res.writeHead(204); res.end(); }
function rtcConfig() { const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }]; const urls = process.env.TURN_URLS || process.env.TURN_URL; if (urls) iceServers.push({ urls: urls.split(',').map(value => value.trim()).filter(Boolean), username: process.env.TURN_USERNAME || '', credential: process.env.TURN_CREDENTIAL || '' }); return { iceServers }; }
function serveStatic(req, res) { const url = new URL(req.url, `http://${req.headers.host}`); const requested = url.pathname === '/' ? '/index.html' : url.pathname; const safePath = path.normalize(path.join(ASSET_ROOT, requested)); if (!safePath.startsWith(ASSET_ROOT)) { res.writeHead(403); return res.end('Forbidden'); } fs.readFile(safePath, (error, data) => { if (error) { res.writeHead(error.code === 'ENOENT' ? 404 : 500); return res.end('Not found'); } res.writeHead(200, { 'Content-Type': MIME[path.extname(safePath)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(data); }); }

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('ok'); }
  if (url.pathname === '/config' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(rtcConfig())); }
  if (url.pathname === '/signal' && req.method === 'GET') return joinClient(req, res, url.searchParams);
  if (url.pathname === '/signal' && req.method === 'POST') { let raw = ''; req.on('data', chunk => { raw += chunk; }); req.on('end', () => { try { relayMessage(req, res, JSON.parse(raw)); } catch { res.writeHead(400); res.end('JSON inválido'); } }); return; }
  serveStatic(req, res);
});

server.listen(PORT, () => console.log(`zyz rodando em http://localhost:${PORT}`));
