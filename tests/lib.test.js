const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../lib.js');

test('código de sala: 6 caracteres do alfabeto sem ambiguidade e sem repetição em lote', () => {
  const codes = new Set();
  for (let i = 0; i < 500; i += 1) {
    const code = lib.generateRoomCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
    assert.ok(lib.isValidRoom(code));
    codes.add(code);
  }
  assert.ok(codes.size > 495, 'colisões demais para 500 códigos');
});

test('cleanRoom e isValidRoom normalizam e validam códigos digitados', () => {
  assert.equal(lib.cleanRoom(' u2elgo '), 'U2ELGO');
  assert.equal(lib.cleanRoom('ab<c>d-1234567890123'), 'ABCD-1234567');
  assert.ok(lib.isValidRoom('ABCD'));
  assert.ok(!lib.isValidRoom('ABC'));
  assert.ok(!lib.isValidRoom('ABCDEFGHIJKLM'));
  assert.ok(!lib.isValidRoom(''));
});

test('cleanName remove marcação, limita o tamanho e usa o padrão quando vazio', () => {
  assert.equal(lib.cleanName('  Origem   Silva  '), 'Origem Silva');
  assert.equal(lib.cleanName('<b>destino</b>'), 'bdestino/b');
  assert.equal(lib.cleanName('x'.repeat(60)).length, 24);
  assert.equal(lib.cleanName('   '), 'Pessoa na sala');
  assert.equal(lib.cleanName('', ''), '');
});

test('pickMime escolhe o primeiro formato suportado, com fallback', () => {
  const only = list => type => list.includes(type);
  assert.equal(lib.pickMime('webm-vp9', only(['video/webm;codecs=vp9,opus', 'video/webm'])), 'video/webm;codecs=vp9,opus');
  assert.equal(lib.pickMime('webm-vp9', only(['video/webm;codecs=vp8,opus'])), 'video/webm;codecs=vp8,opus');
  assert.equal(lib.pickMime('webm-vp8', only(['video/webm'])), 'video/webm');
  assert.equal(lib.pickMime('webm-vp9', only([])), '');
});

test('videoConstraints aplica resolução, fps, cursor e fonte de verdade', () => {
  const high = lib.videoConstraints({ quality: 1080, fps: 60, cursor: true, source: 'screen' });
  assert.deepEqual(high.width, { ideal: 1920, max: 1920 });
  assert.deepEqual(high.height, { ideal: 1080, max: 1080 });
  assert.deepEqual(high.frameRate, { ideal: 60, max: 60 });
  assert.equal(high.cursor, 'always'); assert.equal(high.displaySurface, 'monitor');
  const low = lib.videoConstraints({ quality: 480, fps: 15, cursor: false, source: 'tab' });
  assert.equal(low.width.ideal, 854); assert.equal(low.height.ideal, 480); assert.equal(low.frameRate.ideal, 15);
  assert.equal(low.cursor, 'never'); assert.equal(low.displaySurface, 'browser');
});

test('bitrateFor, formatTime e formatBytes', () => {
  assert.equal(lib.bitrateFor(1080), 8000000); assert.equal(lib.bitrateFor(720), 4500000); assert.equal(lib.bitrateFor(480), 2500000);
  assert.equal(lib.formatTime(3725), '01:02:05'); assert.equal(lib.formatTime(-4), '00:00:00');
  assert.equal(lib.formatBytes(2621440), '2.5 MB'); assert.equal(lib.formatBytes(2048), '2 KB');
});

test('memberState descreve Transmitindo, Assistindo, Conectando e Reconectando', () => {
  const base = { signalOnline: true, connection: 'connected' };
  assert.equal(lib.memberState({ ...base, isSelf: true, sharing: true }), 'Transmitindo');
  assert.equal(lib.memberState({ ...base, isSelf: true, watching: true }), 'Assistindo');
  assert.equal(lib.memberState({ ...base, isSelf: false, peerState: 'sharing' }), 'Transmitindo');
  assert.equal(lib.memberState({ ...base, isSelf: false, peerState: 'watching' }), 'Assistindo');
  assert.equal(lib.memberState({ ...base, isSelf: false, peerState: 'idle' }), 'Na sala');
  assert.equal(lib.memberState({ ...base, connection: 'connecting', isSelf: false, peerState: 'sharing' }), 'Conectando…');
  assert.equal(lib.memberState({ ...base, connection: 'reconnecting', isSelf: true, sharing: true }), 'Reconectando…');
  assert.equal(lib.memberState({ ...base, signalOnline: false, isSelf: false, peerState: 'idle' }), 'Reconectando…');
});

test('FPS usa o intervalo real e descarta outra faixa, tempo inválido e reset', () => {
  const start = { id:'a', time:250, frames:90 };
  for (const sample of [{id:'b',time:500,frames:10},{id:'a',time:251,frames:0},
    {id:'a',time:250,frames:99},{id:'a',time:1000,frames:null}])
    assert.equal(lib.frameRate(start,sample),null);
  assert.equal(lib.frameRate(null,start),null);
  assert.equal(lib.frameRate(start,{id:'a',time:2250,frames:150}),30);
  assert.equal(lib.frameRate(start,{id:'a',time:275,frames:90}),0);
});

test('nove perfis respeitam o teto, a fonte e o cursor', () => {
  for (const quality of [480,720,1080]) for (const fps of [15,30,60]) {
    const v = lib.videoConstraints({quality,fps,cursor:false,source:'window'});
    assert.equal(v.height.max,quality);
    assert.equal(v.frameRate.max,fps);
    assert.equal(v.cursor,'never');
    assert.equal(v.displaySurface,'window');
  }
});
