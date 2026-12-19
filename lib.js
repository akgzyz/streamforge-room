/* Funções puras compartilhadas entre o navegador (app.js) e o servidor/testes (Node). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.zyzLib = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const QUALITY_SIZES = { 1080: [1920, 1080], 720: [1280, 720], 480: [854, 480] };
  const BITRATES = { 1080: 8000000, 720: 4500000, 480: 2500000 };
  const FORMAT_MIMES = {
    'webm-vp9': ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'],
    'webm-vp8': ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'],
    webm: ['video/webm', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus']
  };

  function cleanRoom(value) { return String(value || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 12); }
  function isValidRoom(code) { return /^[A-Z0-9-]{4,12}$/.test(String(code || '')); }
  function cleanClientId(value) { return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40); }
  function cleanName(value, fallback = 'Pessoa na sala') {
    const name = String(value || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);
    return name || fallback;
  }

  function randomValues(length) {
    const bytes = new Uint8Array(length);
    const source = (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues)
      ? globalThis.crypto
      : require('node:crypto').webcrypto;
    source.getRandomValues(bytes);
    return bytes;
  }
  // 32 símbolos dividem 256 igualmente: sem viés. Sem 0/O/1/I para evitar confusão ao digitar.
  function generateRoomCode(length = 6) {
    return Array.from(randomValues(length), byte => ROOM_ALPHABET[byte % ROOM_ALPHABET.length]).join('');
  }
  function generateClientId() { return Array.from(randomValues(12), byte => (byte % 36).toString(36)).join(''); }

  function formatTime(totalSeconds) {
    const seconds = Math.max(0, Math.floor(totalSeconds));
    const h = String(Math.floor(seconds / 3600)).padStart(2, '0');
    const m = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
    const s = String(seconds % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  }
  function formatBytes(bytes) { return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`; }

  function pickMime(formatKey, isSupported) {
    const options = FORMAT_MIMES[formatKey] || FORMAT_MIMES['webm-vp9'];
    return options.find(type => isSupported(type)) || '';
  }
  function supportedFormats(isSupported) {
    return Object.keys(FORMAT_MIMES).filter(key => FORMAT_MIMES[key].slice(0, 1).some(type => isSupported(type)) || (key === 'webm' && isSupported('video/webm')));
  }
  function bitrateFor(quality) { return BITRATES[quality] || BITRATES[480]; }

  function videoConstraints({ quality = 1080, fps = 60, cursor = true, source = 'screen' } = {}) {
    const [width, height] = QUALITY_SIZES[quality] || QUALITY_SIZES[1080];
    const surface = { screen: 'monitor', window: 'window', tab: 'browser' }[source];
    return {
      width: { ideal: width, max: width }, height: { ideal: height, max: height },
      frameRate: { ideal: fps, max: fps }, cursor: cursor ? 'always' : 'never',
      ...(surface ? { displaySurface: surface } : {})
    };
  }

  // Rótulo do estado de uma pessoa na lista de membros.
  function memberState({ sharing, watching, signalOnline, connection, peerState, isSelf }) {
    if (!signalOnline) return 'Reconectando…';
    if (connection === 'reconnecting' || connection === 'failed') return 'Reconectando…';
    if (connection === 'connecting' || connection === 'new') return 'Conectando…';
    if (isSelf) return sharing ? 'Transmitindo' : watching ? 'Assistindo' : 'Na sala';
    return peerState === 'sharing' ? 'Transmitindo' : peerState === 'watching' ? 'Assistindo' : 'Na sala';
  }

  function frameRate(previous, current) {
    if (!previous || current.id !== previous.id) return null;
    const elapsed = current.time - previous.time;
    const frames = current.frames - previous.frames;
    if (![previous.frames, current.frames, elapsed].every(Number.isFinite) || elapsed <= 0 || frames < 0) return null;
    return Math.round(frames * 1000 / elapsed);
  }

  return { frameRate, ROOM_ALPHABET, cleanRoom, isValidRoom, cleanClientId, cleanName, generateRoomCode, generateClientId, formatTime, formatBytes, pickMime, supportedFormats, bitrateFor, videoConstraints, memberState };
});
