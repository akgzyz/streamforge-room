'use strict';
(() => {
  const lib = window.zyzLib;
  const { cleanRoom, isValidRoom, generateRoomCode, generateClientId, formatTime, formatBytes, pickMime, supportedFormats, bitrateFor, videoConstraints, memberState } = lib;

  const NAME_KEY = 'zyz-display-name';
  const VOLUME_KEY = 'zyz-volume';
  const PREFS_KEY = 'zyz-prefs';
  const FIXED_ROOM_KEY = 'zyz-fixed-room';
  const MAX_RESTARTS = 4;
  const HIDE_CONTROLS_MS = 3000;
  const MAX_RECORDINGS = 5;
  const MAX_BYTES = 256 * 1024 * 1024;
  const downloads = new Set();

  // ---------- util ----------
  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  function readStorage(key) { try { return localStorage.getItem(key); } catch { return null; } }
  function writeStorage(key, value) { try { localStorage.setItem(key, value); } catch { /* armazenamento bloqueado: segue sem salvar */ } }
  function readJson(key) { try { return JSON.parse(readStorage(key) || '{}') || {}; } catch { return {}; } }

  const prefs = Object.assign({ quality: 1080, fps: 60, source: 'screen', systemAudio: true, mic: false, cursor: true, format: 'webm-vp9' }, readJson(PREFS_KEY));
  const savePrefs = () => writeStorage(PREFS_KEY, JSON.stringify(prefs));

  const els = {};
  [
    'nameGate', 'nameForm', 'displayNameInput', 'appShell', 'railBrand', 'railCreateRoom', 'sidebar', 'sidebarClose', 'roomLabel', 'inviteFriendButton', 'stageChannel', 'recordingsChannel', 'recordingsCount',
    'captureUnsupported', 'sourceSelect', 'qualityOptions', 'fpsOptions', 'systemAudioToggle', 'microphoneToggle', 'micState', 'cursorToggle', 'formatSelect',
    'currentUserAvatar', 'currentUserName', 'sidebarStatus', 'settingsButton', 'menuButton', 'roomChip', 'roomCode', 'livePill', 'livePillText', 'membersToggleButton',
    'stageShell', 'stage', 'stageEmpty', 'emptyTitle', 'emptySubtitle', 'stageSpinner', 'stageSteps', 'retryButton', 'stageModeLabel', 'qualityGroup', 'qualityBadge', 'fpsBadge',
    'recordingIndicator', 'timer', 'volumeBox', 'volumeRange', 'tapToPlay', 'dock', 'micButton', 'systemAudioButton', 'shareButton', 'recordButton', 'downloadButton', 'soundButton', 'viewButton', 'pipButton', 'fullscreenButton',
    'resolutionMetric', 'resolutionSub', 'fpsMetric', 'fpsSub', 'audioMetric', 'audioSub', 'recordingMetric', 'recordingSub',
    'membersPanel', 'membersTitle', 'leaveRoomButton', 'membersClose', 'selfMember', 'memberSelfAvatar', 'memberSelfName', 'selfState', 'editNameButton', 'peerMember', 'peerAvatar', 'peerName', 'peerState',
    'roomInput', 'joinRoomButton', 'createRoomButton', 'fixedRoomButton', 'inviteBox', 'inviteLink', 'copyInviteButton', 'roomStatus', 'scrim',
    'settingsDialog', 'settingsForm', 'settingsNameInput', 'settingsCancel', 'recordingsDialog', 'recordingsList', 'recordingsClose', 'toastRegion'
  ].forEach(id => { els[id] = $(id); if (!els[id]) console.error(`zyz: elemento #${id} não encontrado no HTML`); });
  const video = els.stage;

  function displayMediaApi() {
    if (typeof navigator.mediaDevices?.getDisplayMedia === 'function') return navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    if (typeof navigator.getDisplayMedia === 'function') return navigator.getDisplayMedia.bind(navigator);
    return null;
  }
  const canCapture = Boolean(displayMediaApi());
  const pipSupported = Boolean(document.pictureInPictureEnabled && typeof video.requestPictureInPicture === 'function');
  const fullscreenSupported = Boolean(els.stageShell.requestFullscreen || els.stageShell.webkitRequestFullscreen);

  // ---------- estado ----------
  const state = {
    name: '', clientId: generateClientId(), roomId: null, role: null, announcedRoom: null,
    // sinalização
    es: null, sigGen: 0, signalOnline: false, sigRetries: 0, sigTimer: null, sendChain: Promise.resolve(), lastSignalFailureAt: 0,
    // par e conexão
    peer: null, pairPending: null, earlySignals: [], rtc: null, rtcGen: 0, rtcConfig: null,
    // palco
    mode: 'empty', stageHasFrames: false, remoteFrames: false, viewingPaused: false, soundOn: false, needsGesture: false, playAttempt: 0, pseudoFullscreen: false,
    stats: { width: 0, height: 0, fps: 0 }, frameSample: null, statsTimer: null, hideTimer: null,
    // captura
    captureId: 0, capturePending: false, micId: 0, micPending: false, display: null, out: null, audio: null, micStream: null,
    // gravação
    recorder: null, recStart: 0, recordings: [], recordingSource: null,
    // interface
    lastPresenceKey: '', creatingRoom: false
  };

  // ---------- avisos e atividade ----------
  function showToast(message, kind = '') {
    const toast = document.createElement('div');
    toast.className = `toast ${kind}`.trim();
    toast.textContent = message;
    els.toastRegion.append(toast);
    while (els.toastRegion.children.length > 3) els.toastRegion.firstElementChild.remove();
    setTimeout(() => toast.remove(), kind === 'error' ? 6500 : 4200);
  }

  // O painel de atividade foi removido para manter a interface limpa e leve.
  // As chamadas antigas continuam seguras durante a transição e não geram DOM nem timers.
  function logActivity() {}

  // ---------- nome ----------
  function initials(name) { return name.split(/\s+/).map(part => part[0] || '').join('').slice(0, 2).toUpperCase() || 'V'; }
  function applyName(name) {
    state.name = name;
    const short = initials(name);
    els.currentUserName.textContent = name; els.currentUserAvatar.textContent = short;
    els.memberSelfName.textContent = name; els.memberSelfAvatar.textContent = short;
    render();
  }
  function unlockApp() { els.nameGate.hidden = true; els.appShell.dataset.locked = 'false'; }
  function saveName(raw) {
    const name = lib.cleanName(raw, '');
    if (!name) return false;
    writeStorage(NAME_KEY, name); applyName(name); return true;
  }

  // ---------- estado derivado e interface ----------
  function connection() { return !state.roomId ? 'none' : !state.peer ? 'alone' : state.rtc ? state.rtc.conn : 'connecting'; }
  function isWatching() { return state.mode === 'remote' && state.remoteFrames && !state.viewingPaused; }
  function presenceState() { return state.out ? 'sharing' : isWatching() ? 'watching' : 'idle'; }
  function hasOutgoingAudio() { return Boolean(state.audio && ((state.audio.hasSystem && prefs.systemAudio) || state.micStream)); }
  function recordSource() { return state.out || (isWatching() && state.rtc ? state.rtc.remoteStream : null); }

  function pillInfo() {
    const conn = connection();
    if (state.recorder && state.recorder.state === 'recording') return ['Gravando', 'live'];
    if (state.signalFailed) return ['Sem conexão','error'];
    if (state.roomId && !state.signalOnline) return ['Reconectando…', 'warn'];
    if (state.out) return state.peer && conn === 'connected' ? ['Ao vivo', 'live'] : ['Prévia local', 'live'];
    if (isWatching()) return ['Assistindo', 'live'];
    if (!state.roomId) return ['Pronto para transmitir', ''];
    if (!state.peer) return ['Aguardando alguém entrar', ''];
    if (conn === 'failed') return ['Sem conexão', 'error'];
    if (conn === 'reconnecting') return ['Reconectando…', 'warn'];
    if (conn === 'connecting') return ['Conectando…', 'warn'];
    if (state.viewingPaused) return ['Transmissão pausada', ''];
    if (state.peer.state === 'sharing') return ['Conectando à transmissão…', 'warn'];
    return ['Aguardando transmissão', ''];
  }

  function renderPresence() {
    const conn = connection();
    const signalOnline = !state.roomId || state.signalOnline;
    const connectionForLabel = state.peer ? conn : 'connected';
    const selfLabel = !state.roomId && !state.out ? 'Pronto' : memberState({ sharing: Boolean(state.out), watching: isWatching(), signalOnline, connection: connectionForLabel, isSelf: true });
    els.selfState.textContent = selfLabel;
    els.selfMember.dataset.state = state.out ? 'sharing' : isWatching() ? 'watching' : 'idle';
    if (state.peer) {
      els.peerName.textContent = state.peer.name; els.peerAvatar.textContent = initials(state.peer.name);
      els.peerState.textContent = memberState({ signalOnline, connection: conn, peerState: state.peer.state, isSelf: false });
      els.peerMember.classList.remove('waiting'); els.peerMember.dataset.state = state.peer.state;
    } else {
      els.peerName.textContent = 'Aguardando alguém'; els.peerAvatar.textContent = '?';
      els.peerState.textContent = state.roomId ? 'Envie o link da sala para convidar' : 'Crie uma sala para convidar';
      els.peerMember.classList.add('waiting'); els.peerMember.dataset.state = 'idle';
    }
    els.membersTitle.textContent = `Membros — ${state.peer ? 2 : 1}`;
    const [text, kind] = pillInfo();
    els.livePillText.textContent = text; els.livePill.dataset.kind = kind; els.sidebarStatus.textContent = text;
    els.livePill.classList.toggle('live', kind === 'live');
  }

  function renderRoom() {
    const inRoom = Boolean(state.roomId);
    const fixed = fixedRoomCode();
    els.roomLabel.textContent = inRoom ? `Sala ${state.roomId}` : 'Sem sala';
    els.roomCode.textContent = inRoom ? state.roomId : '——';
    els.roomChip.disabled = !inRoom;
    els.inviteBox.hidden = !inRoom; els.leaveRoomButton.disabled = !inRoom;
    els.inviteLink.value = inRoom ? roomInvite(state.roomId) : '';
    if (document.activeElement !== els.roomInput) els.roomInput.value = inRoom ? state.roomId : els.roomInput.value;
    setButton(els.fixedRoomButton, {
      text: fixed ? 'Abrir sala fixa' : 'Criar sala fixa',
      label: fixed ? `Abrir sala fixa ${fixed}` : 'Criar uma sala fixa',
      title: fixed ? `Abrir sala fixa ${fixed}` : 'Criar uma sala fixa que não muda'
    });
  }

  function renderSettings() {
    els.qualityOptions.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.quality) === prefs.quality)));
    els.fpsOptions.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.fps) === prefs.fps)));
    els.sourceSelect.value = prefs.source; els.systemAudioToggle.checked = prefs.systemAudio; els.cursorToggle.checked = prefs.cursor;
    els.microphoneToggle.checked = Boolean(state.micStream) || (!state.out && prefs.mic);
    els.micState.textContent = state.micStream ? 'Microfone ativo' : prefs.mic ? 'Será ligado ao compartilhar' : 'Desativado';
    if ([...els.formatSelect.options].some(option => option.value === prefs.format)) els.formatSelect.value = prefs.format;
    els.captureUnsupported.hidden = canCapture;
    if (!canCapture) els.captureUnsupported.textContent = unsupportedMessage();
  }

  function unsupportedMessage() {
    if (window.isSecureContext === false) return 'A captura de tela exige uma conexão segura (HTTPS). Abra o endereço https do zyz.';
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    return mobile
      ? 'Aqui você pode assistir. Para compartilhar a tela no Android, abra Membros e baixe o aplicativo zyz.'
      : 'Este aparelho ou navegador não permite compartilhar a tela. Você pode assistir às transmissões. Para transmitir, use Chrome, Edge ou Firefox no computador.';
  }

  function setButton(button, { icon, label, text, pressed, hidden, disabled, title }) {
    if (hidden !== undefined) button.hidden = hidden;
    if (disabled !== undefined) button.disabled = disabled;
    if (icon) button.querySelector('use')?.setAttribute('href', `#${icon}`);
    if (text !== undefined) { const span = button.querySelector('span'); if (span) span.textContent = text; }
    if (label) button.setAttribute('aria-label', label);
    if (title !== undefined) button.title = title;
    if (pressed !== undefined) { button.setAttribute('aria-pressed', String(pressed)); button.classList.toggle('active', pressed); }
  }

  function renderControls() {
    const sharing = Boolean(state.out);
    const peerSharing = state.peer?.state === 'sharing';
    const remote = state.mode === 'remote';
    setButton(els.shareButton, {
      hidden: false, icon: sharing ? 'i-stop' : 'i-screen', text: sharing ? 'Parar transmissão' : state.capturePending ? 'Cancelar captura' : 'Compartilhar tela',
      label: sharing ? 'Parar transmissão' : state.capturePending ? 'Cancelar captura' : 'Compartilhar tela', disabled: !sharing && !state.capturePending && peerSharing,
      title: !sharing && peerSharing ? `${state.peer.name} já está transmitindo` : sharing ? 'Parar transmissão' : 'Compartilhar tela'
    });
    els.shareButton.classList.toggle('stop', sharing);
    const micOn = state.out ? Boolean(state.micStream) : prefs.mic;
    els.microphoneToggle.disabled = state.micPending || state.capturePending;
    setButton(els.micButton, { disabled: state.micPending || state.capturePending, hidden: !canCapture, icon: micOn ? 'i-mic' : 'i-mic-off', label: micOn ? 'Desligar microfone' : 'Ligar microfone', pressed: micOn });
    setButton(els.systemAudioButton, { hidden: !canCapture, icon: prefs.systemAudio ? 'i-volume' : 'i-volume-off', label: prefs.systemAudio ? 'Desativar áudio do sistema' : 'Ativar áudio do sistema', pressed: prefs.systemAudio });
    const recording = state.recorder && state.recorder.state === 'recording';
    setButton(els.recordButton, { disabled: !recording && (!recordSource() || Boolean(state.recorder)), title: !recordSource() ? 'Compartilhe ou assista antes de gravar' : recording ? 'Parar gravação' : 'Gravar', text: recording ? 'Parar gravação' : 'Gravar', label: recording ? 'Parar gravação' : 'Gravar', icon: recording ? 'i-stop' : 'i-record' });
    els.recordButton.classList.toggle('active', Boolean(recording));
    setButton(els.downloadButton, { disabled: !state.recordings.length });
    const peerHasAudio = Boolean(state.peer?.audio);
    setButton(els.soundButton, { hidden: !(remote && peerHasAudio && video.muted && state.stageHasFrames) });
    const canToggleView = (remote || state.viewingPaused) && !sharing && Boolean(state.peer);
    setButton(els.viewButton, { hidden: !canToggleView, icon: state.viewingPaused ? 'i-eye' : 'i-eye-off', text: state.viewingPaused ? 'Voltar a assistir' : 'Parar de assistir', label: state.viewingPaused ? 'Voltar a assistir' : 'Parar de assistir', title: state.viewingPaused ? 'Voltar a assistir' : 'Parar de assistir' });
    setButton(els.pipButton, { hidden: !(pipSupported && state.mode !== 'empty' && state.stageHasFrames) });
    const full = isFullscreen();
    setButton(els.fullscreenButton, { icon: full ? 'i-collapse' : 'i-expand', label: full ? 'Sair da tela cheia' : 'Tela cheia', title: full ? 'Sair da tela cheia' : 'Tela cheia', pressed: full });
    els.volumeBox.hidden = !(remote && state.stageHasFrames && peerHasAudio);
    els.recordingsCount.hidden = !state.recordings.length; els.recordingsCount.textContent = String(state.recordings.length);
    els.menuButton.setAttribute('aria-expanded', String(els.appShell.classList.contains('sidebar-open')));
    els.membersToggleButton.setAttribute('aria-expanded', String(els.appShell.classList.contains('members-open')));
  }

  function renderStage() {
    const mode = state.mode;
    const waiting = mode !== 'empty' && !state.stageHasFrames;
    const conn = connection();
    els.stageShell.dataset.mode = mode;
    els.stageShell.classList.toggle('has-frames', mode !== 'empty' && state.stageHasFrames);
    els.stageEmpty.hidden = !(mode === 'empty' || waiting);
    let title = 'Transmita sua tela'; let subtitle = 'Compartilhe tela, janela ou aba com áudio. Quem entrar na sala assiste ao vivo.';
    let spinner = false; let steps = false; let retry = false;
    const failed = state.signalFailed || (state.roomId && state.peer && conn === 'failed');
    if (state.signalFailed) {
      title = 'Conexão com a sala perdida'; subtitle = 'Verifique a internet e tente novamente.'; retry = true;
    } else if (failed) {
      title = 'Não foi possível conectar'; subtitle = 'A sua rede ou a da outra pessoa bloqueou a conexão direta. Troque de rede (por exemplo Wi-Fi e 4G) ou peça para configurar um servidor TURN.'; retry = true;
    } else if (mode === 'local') { title = 'Iniciando a prévia…'; subtitle = ''; spinner = true; }
    else if (mode === 'remote') { title = 'Conectando à transmissão…'; subtitle = `O vídeo de ${state.peer ? state.peer.name : 'quem está transmitindo'} aparece em instantes.`; spinner = true; }
    else if (state.viewingPaused) { title = 'Você parou de assistir'; subtitle = 'Use “Voltar a assistir” para retomar a transmissão.'; }
    else if (state.roomId && !state.signalOnline) { title = 'Reconectando à sala…'; subtitle = 'Se o servidor estiver acordando, pode levar alguns segundos.'; spinner = true; }
    else if (state.peer && state.peer.state === 'sharing') { title = 'Conectando à transmissão…'; subtitle = `O vídeo de ${state.peer.name} aparece em instantes.`; spinner = true; }
    else if (state.peer) { title = 'Aguardando transmissão'; subtitle = `${state.peer.name} ainda não compartilhou a tela.`; steps = canCapture; }
    else if (state.roomId) { title = 'Aguardando alguém entrar'; subtitle = 'Envie o link da sala para convidar.'; steps = true; }
    else steps = true;
    if (!canCapture && !failed && mode === 'empty' && !spinner) subtitle = `${subtitle} ${unsupportedMessage()}`.trim();
    els.emptyTitle.textContent = title; els.emptySubtitle.textContent = subtitle; els.emptySubtitle.hidden = !subtitle;
    els.stageSpinner.hidden = !spinner; els.stageSteps.hidden = !steps; els.retryButton.hidden = !retry;

    const showBadges = mode !== 'empty' && state.stageHasFrames;
    els.stageModeLabel.hidden = !showBadges;
    els.stageModeLabel.textContent = mode === 'local' && !state.peer ? 'PRÉVIA' : 'TRANSMISSÃO AO VIVO';
    els.qualityGroup.hidden = !showBadges;
    renderBadges();
    els.tapToPlay.hidden = !state.needsGesture;
  }

  function renderBadges() {
    const { width, height, fps } = state.stats;
    els.qualityBadge.textContent = width ? `${width} × ${height}` : '—'; els.fpsBadge.textContent = Number.isFinite(fps) ? `${fps} FPS` : '—';
  }

  function renderStats() {
    const { width, height, fps } = state.stats;
    const active = state.mode !== 'empty' && state.stageHasFrames;
    els.resolutionMetric.textContent = active && width && height ? `${width} × ${height}` : active ? 'Indisponível' : '—';
    els.resolutionSub.textContent = active ? (state.mode === 'local' ? 'Resolução capturada' : 'Resolução recebida') : 'Sem transmissão';
    els.fpsMetric.textContent = active && Number.isFinite(fps) ? `${fps} FPS` : active ? 'Indisponível' : '—';
    els.fpsSub.textContent = active ? (state.mode === 'local' ? 'Prévia exibida' : 'Vídeo exibido') : 'Sem transmissão';
    if (state.out && state.audio) {
      const system = state.audio.hasSystem && prefs.systemAudio; const mic = Boolean(state.micStream);
      els.audioMetric.textContent = system && mic ? 'Sistema + mic' : system ? 'Sistema' : mic ? 'Microfone' : 'Desligado';
      els.audioSub.textContent = system || mic ? 'Faixa mixada' : state.audio.hasSystem ? 'Áudio do sistema pausado' : 'O navegador não enviou áudio';
    } else if (state.mode === 'remote' && active) {
      const live = video.srcObject?.getAudioTracks().some(t => t.readyState === 'live' && !t.muted);
      els.audioMetric.textContent = !state.peer?.audio ? 'Sem áudio' : !live ? 'Aguardando' : video.muted || !video.volume ? 'Mudo' : 'Ligado';
      els.audioSub.textContent = !state.peer?.audio ? 'A transmissão não traz áudio' : !live ? 'Aguardando faixa' : video.muted ? 'Use “Ativar som”' : !video.volume ? 'Volume zerado' : 'Faixa recebida';
    } else { els.audioMetric.textContent = 'Em espera'; els.audioSub.textContent = 'Aguardando captura'; }
    const recording = state.recorder && state.recorder.state === 'recording';
    if (recording) { els.recordingMetric.textContent = formatTime((Date.now() - state.recStart) / 1000); els.recordingSub.textContent = 'Gravando'; }
    else if (state.recordings.length) { els.recordingMetric.textContent = formatBytes(state.recordings[0].blob.size); els.recordingSub.textContent = 'Pronta para baixar'; }
    else { els.recordingMetric.textContent = 'Pronta'; els.recordingSub.textContent = 'WebM'; }
    els.recordingIndicator.hidden = !recording;
    els.timer.textContent = recording ? formatTime((Date.now() - state.recStart) / 1000) : '00:00:00';
  }

  function render() {
    renderPresence(); renderRoom(); renderSettings(); renderControls(); renderStage(); renderStats();
    const key = `${state.name}|${presenceState()}|${hasOutgoingAudio()}`;
    if (key !== state.lastPresenceKey && state.roomId && state.signalOnline && state.name) {
      state.lastPresenceKey = key;
      sendSignal({ type: 'presence', name: state.name, state: presenceState(), audio: hasOutgoingAudio() });
    }
    updateAutoHide();
  }

  // ---------- palco: vídeo único ----------
  function videoHasFrames() { return Boolean(video.srcObject) && video.readyState >= 2 && video.videoWidth > 0 && !video.paused; }
  function syncFrames() {
    const has = videoHasFrames();
    if (has === state.stageHasFrames) return;
    state.stageHasFrames = has;
    if (state.mode === 'remote') {
      state.remoteFrames = has;
      if (has) { logActivity('Você está assistindo à transmissão', 'ok'); maybeAutoUnmute(); }
    }
    if (has) { state.needsGesture = false; state.frameSample = null; }
    render();
    if (has) pollStats();
  }

  function playVideo() {
    const attempt = ++state.playAttempt;
    const promise = video.play();
    if (!promise) return;
    promise.then(() => { if (attempt === state.playAttempt && state.needsGesture) { state.needsGesture = false; render(); } }).catch(error => {
      if (attempt !== state.playAttempt || !video.srcObject) return;
      if (error.name === 'AbortError' && !video.paused) return; // um novo carregamento interrompeu: tenta de novo, sem alarme
      if (error.name === 'NotAllowedError') {
        if (!video.muted) { video.muted = true; state.soundOn = false; playVideo(); return; } // sem som o navegador sempre deixa tocar
        state.needsGesture = true; render(); return;
      }
      logActivity(`Falha ao reproduzir o vídeo: ${error.message}`, 'error');
      showToast('Não consegui reproduzir o vídeo. Toque no palco para tentar de novo.', 'error'); state.needsGesture = true; render();
    });
  }

  function setStageStream(stream, mode) {
    if (video.srcObject !== stream) { state.frameSample = null; state.stats = {width:0,height:0,fps:null}; }
    state.mode = mode;
    if (!state.statsTimer) state.statsTimer = setInterval(pollStats, 1000);
    if (video.srcObject !== stream) { video.srcObject = stream; state.stageHasFrames = false; if (mode === 'remote') state.remoteFrames = false; }
    video.muted = mode === 'local' || !state.soundOn;
    const saved = Number(readStorage(VOLUME_KEY)); video.volume = Number.isFinite(saved) && readStorage(VOLUME_KEY) !== null ? Math.min(1, Math.max(0, saved)) : 1;
    els.volumeRange.value = String(video.volume);
    playVideo(); render();
  }
  function clearStage() {
    clearInterval(state.statsTimer); state.statsTimer = null; state.frameSample = null;
    state.mode = 'empty'; state.stageHasFrames = false; state.remoteFrames = false; state.needsGesture = false; state.playAttempt += 1; state.stats = { width: 0, height: 0, fps: 0 };
    try { video.pause(); } catch { /* sem vídeo carregado */ }
    video.srcObject = null; render();
  }
  function showLocal() { setStageStream(state.out, 'local'); }
  function showRemote(ctx) { if (state.out || state.viewingPaused || state.rtc !== ctx) return; setStageStream(ctx.remoteStream, 'remote'); }
  function refreshStage() { // decide o que o palco mostra agora
    if (state.out) showLocal();
    else if (state.rtc && !state.viewingPaused && state.rtc.remoteStream.getVideoTracks().length && state.peer?.state === 'sharing') showRemote(state.rtc);
    else clearStage();
  }

  async function enableSound(fromGesture) {
    if (state.mode !== 'remote') return;
    video.muted = false; state.soundOn = true;
    // Atualiza o dock imediatamente: `play()` pode resolver antes de a continuação
    // desta função voltar do await, deixando o botão "Ativar som" visível por um
    // frame mesmo quando o áudio já foi liberado pelo gesto do usuário.
    render();
    try { await video.play(); } catch {
      video.muted = true; state.soundOn = false; playVideo();
      if (fromGesture) showToast('O navegador ainda bloqueou o som. Toque no vídeo e tente de novo.', 'error');
    }
    render();
  }
  function maybeAutoUnmute() {
    if (state.peer?.audio && state.mode === 'remote' && navigator.userActivation?.hasBeenActive) enableSound(false);
  }

  video.addEventListener('loadedmetadata', syncFrames); video.addEventListener('loadeddata', syncFrames);
  video.addEventListener('playing', syncFrames); video.addEventListener('pause', syncFrames);
  video.addEventListener('resize', () => {
    syncFrames();
    if (state.rtc && state.out && video.srcObject === state.out) applySenderParams(state.rtc);
  });
  video.addEventListener('emptied', syncFrames);
  video.addEventListener('volumechange', () => { if (state.mode === 'remote') { writeStorage(VOLUME_KEY, String(video.volume)); els.volumeRange.value = String(video.volume); } renderControls(); renderStats(); });
  els.volumeRange.addEventListener('input', event => { video.volume = Number(event.target.value); if (video.muted && video.volume > 0) enableSound(true); revealControls(); });
  els.tapToPlay.addEventListener('click', () => { state.needsGesture = false; if (state.mode === 'remote' && state.peer?.audio) { enableSound(true); } else playVideo(); render(); });
  video.addEventListener('click', () => { if (state.needsGesture) { state.needsGesture = false; playVideo(); } });

  // ---------- controles flutuantes ----------
  function shouldAutoHide() { return state.mode !== 'empty' && state.stageHasFrames && !state.needsGesture; }
  function setControlsHidden(hidden) { els.stageShell.classList.toggle('controls-hidden', hidden); }
  function updateAutoHide() {
    if (!shouldAutoHide()) { clearTimeout(state.hideTimer); state.hideTimer = null; setControlsHidden(false); return; }
    if (!state.hideTimer && !els.stageShell.classList.contains('controls-hidden')) scheduleHide();
  }
  function scheduleHide() {
    clearTimeout(state.hideTimer);
    state.hideTimer = setTimeout(() => {
      state.hideTimer = null;
      if (!shouldAutoHide()) return;
      const focusInside = els.dock.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
      if (els.dock.matches(':hover') || focusInside) { scheduleHide(); return; }
      setControlsHidden(true);
    }, HIDE_CONTROLS_MS);
  }
  function revealControls() { setControlsHidden(false); if (shouldAutoHide()) scheduleHide(); }
  ['pointermove', 'pointerdown', 'touchstart', 'keydown', 'focusin'].forEach(type => els.stageShell.addEventListener(type, revealControls, { passive: true }));

  // ---------- tela cheia e imagem sobre imagem ----------
  function isFullscreen() { return Boolean(document.fullscreenElement || document.webkitFullscreenElement || state.pseudoFullscreen || video.webkitDisplayingFullscreen); }
  function setPseudoFullscreen(on) {
    state.pseudoFullscreen = on; els.stageShell.classList.toggle('pseudo-fullscreen', on); document.body.classList.toggle('no-scroll', on); render();
  }
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) { await (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
      if (state.pseudoFullscreen) { setPseudoFullscreen(false); return; }
      if (els.stageShell.requestFullscreen) await els.stageShell.requestFullscreen({ navigationUI: 'hide' });
      else if (els.stageShell.webkitRequestFullscreen) els.stageShell.webkitRequestFullscreen();
      else if (typeof video.webkitEnterFullscreen === 'function' && state.stageHasFrames) video.webkitEnterFullscreen(); // iPhone
      else { setPseudoFullscreen(true); showToast('Seu navegador não tem tela cheia nativa. Usei uma tela cheia simulada; toque de novo para sair.'); return; }
      try { await screen.orientation?.lock?.('landscape'); } catch { /* nem todo aparelho permite travar a rotação */ }
    } catch (error) {
      setPseudoFullscreen(true);
      showToast('O navegador bloqueou a tela cheia nativa. Usei uma tela cheia simulada; toque de novo para sair.');
    }
  }
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(type => document.addEventListener(type, () => { if (!document.fullscreenElement && !document.webkitFullscreenElement) { try { screen.orientation?.unlock?.(); } catch { /* sem trava de rotação */ } } render(); }));
  async function togglePip() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (state.stageHasFrames) await video.requestPictureInPicture();
    } catch (error) { showToast(`Não foi possível abrir a imagem sobre imagem: ${error.message}`, 'error'); }
  }

  // ---------- captura ----------
  async function requestDisplay() {
    const getDisplayMedia = displayMediaApi();
    if (!getDisplayMedia) throw new DOMException('Este navegador não oferece captura de tela.', 'NotSupportedError');
    const base = { systemAudio: prefs.systemAudio ? 'include' : 'exclude', windowAudio: 'system', surfaceSwitching: 'include', selfBrowserSurface: 'exclude', monitorTypeSurfaces: 'include' };
    const options = { video: videoConstraints({ quality: prefs.quality, fps: prefs.fps, cursor: prefs.cursor, source: prefs.source }), audio: prefs.systemAudio, ...base };
    try { return await getDisplayMedia(options); }
    catch (error) {
      if (error.name !== 'TypeError' && error.name !== 'OverconstrainedError') throw error;
      return getDisplayMedia({ video: true, audio: prefs.systemAudio }); // navegador que não aceita as opções avançadas
    }
  }

  async function buildMixer(display) {
    const Context = window.AudioContext || window.webkitAudioContext;
    const ctx = new Context(); const dest = ctx.createMediaStreamDestination();
    const systemGain = ctx.createGain(); systemGain.gain.value = prefs.systemAudio ? 1 : 0; systemGain.connect(dest);
    const micGain = ctx.createGain(); micGain.gain.value = 0; micGain.connect(dest); // nunca vai para os alto-falantes locais: sem eco
    const audioTracks = display.getAudioTracks().filter(t => t.readyState === 'live');
    const audio = { ctx, dest, systemGain, micGain, micSource: null, hasSystem: audioTracks.some(t => !t.muted) };
    state.audio = audio;
    const changed = () => {
      if (audio !== state.audio) return;
      audio.hasSystem = audioTracks.some(t => t.readyState === 'live' && !t.muted);
      balanceMixer(); render();
    };
    for (const t of audioTracks) for (const event of ['ended','mute','unmute']) t.addEventListener(event,changed);
    if (audioTracks.length) ctx.createMediaStreamSource(new MediaStream(audioTracks)).connect(systemGain);
    try { await ctx.resume(); } catch { showToast('O navegador não ativou o mixer de áudio. O som pode não ser enviado.', 'error'); }
    if (state.audio === audio) balanceMixer();
  }
  function balanceMixer() {
    const audio = state.audio;
    if (!audio) return;
    const system = audio.hasSystem && prefs.systemAudio;
    const gain = system && state.micStream ? 0.5 : 1;
    audio.systemGain.gain.value = system ? gain : 0;
    audio.micGain.gain.value = state.micStream ? gain : 0;
  }

  function closeMixer() {
    const audio = state.audio; state.audio = null;
    if (!audio) return;
    audio.dest.stream.getTracks().forEach(track => track.stop());
    if (audio.ctx.state !== 'closed') audio.ctx.close().catch(() => showToast('Falha ao fechar o áudio.', 'error'));
  }

  async function enableMic() {
    if (state.micStream) return true;
    if (state.micPending || !state.audio) return false;
    if (!navigator.mediaDevices?.getUserMedia) { showToast('Este navegador não permite usar o microfone.', 'error'); return false; }
    const id = ++state.micId;
    state.micPending = true; renderControls();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      if (id !== state.micId || !state.audio) { stream.getTracks().forEach(t => t.stop()); return false; }
      state.micStream = stream;
      if (state.audio) { const source = state.audio.ctx.createMediaStreamSource(stream); source.connect(state.audio.micGain); state.audio.micGain.gain.value = 1; state.audio.micSource = source; balanceMixer(); }
      stream.getAudioTracks()[0]?.addEventListener('ended', () => { if (state.micStream === stream) { disableMic(); showToast('O microfone foi desconectado.', 'error'); render(); } });
      return true;
    } catch (error) {
      if (id !== state.micId) return false;
      disableMic();
      const message = error.name === 'NotFoundError' ? 'Nenhum microfone foi encontrado.' : 'Permissão do microfone não concedida.';
      showToast(message, 'error'); logActivity(message, 'error'); return false;
    } finally { if (id === state.micId) { state.micPending = false; renderControls(); } }
  }
  function disableMic() {
    state.micId++; state.micPending = false;
    state.micStream?.getTracks().forEach(track => track.stop()); state.micStream = null;
    if (state.audio) { try { state.audio.micSource?.disconnect(); } catch { /* já desconectado */ } state.audio.micSource = null; balanceMixer(); }
  }
  async function toggleMic() {
    if (state.out) {
      if (state.micStream) { disableMic(); prefs.mic = false; } else if (await enableMic()) prefs.mic = true;
    } else { prefs.mic = !prefs.mic; showToast(prefs.mic ? 'O microfone será ligado quando você compartilhar a tela.' : 'Microfone desativado.'); }
    savePrefs(); render();
  }
  function toggleSystemAudio(force) {
    prefs.systemAudio = typeof force === 'boolean' ? force : !prefs.systemAudio; savePrefs();
    if (state.audio) {
      balanceMixer();
      if (prefs.systemAudio && !state.audio.hasSystem) showToast('Esta captura não trouxe áudio. Pare e compartilhe de novo marcando “compartilhar áudio” no seletor.', 'error');
    }
    render();
  }

  async function startCapture() {
    if (!displayMediaApi()) { showToast(unsupportedMessage(), 'error'); return; }
    if (state.capturePending || state.out) return;
    if (state.peer?.state === 'sharing') { showToast(`${state.peer.name} já está transmitindo. Espere a transmissão terminar.`, 'error'); return; }
    const id = ++state.captureId;
    state.capturePending = true; render();
    let display = null;
    try {
      display = await requestDisplay();
      if (id !== state.captureId) { display.getTracks().forEach(t => t.stop()); return; }
      state.display = display;
      const [videoTrack] = display.getVideoTracks();
      if (!videoTrack) throw new DOMException('Nenhuma fonte de vídeo foi selecionada.', 'NotFoundError');
      videoTrack.contentHint = prefs.fps >= 30 ? 'motion' : 'detail';
      videoTrack.addEventListener('ended', () => handleCaptureEnded(display), { once: true });
      await buildMixer(display);
      if (id !== state.captureId) return;
      if (prefs.mic) await enableMic();
      if (id !== state.captureId) return;
      if (videoTrack.readyState === 'ended') { handleCaptureEnded(display); return; }
      state.out = new MediaStream([videoTrack, state.audio.dest.stream.getAudioTracks()[0]]);
      refreshStageStats();
      if (state.rtc) attachOutgoing(state.rtc);
      showLocal();
      logActivity(`Captura iniciada em ${state.stats.width} × ${state.stats.height}`, 'ok');
      if (!state.audio.hasSystem && prefs.systemAudio) showToast('Vídeo iniciado, mas o navegador não enviou áudio. No seletor, marque “compartilhar áudio” (tela inteira no Windows ou aba). Tente uma aba com áudio.', 'error');
      else showToast('Transmissão iniciada.', 'success');
    } catch (error) {
      if (id !== state.captureId) return;
      display?.getTracks().forEach(track => track.stop()); disableMic(); closeMixer();
      state.display = null; state.out = null;
      const message = error.name === 'NotAllowedError' || error.name === 'AbortError' ? 'Compartilhamento cancelado. Clique em Compartilhar tela e escolha uma fonte para continuar.'
        : error.name === 'NotFoundError' ? 'Nenhuma fonte de tela foi encontrada.'
        : error.name === 'NotReadableError' ? 'O sistema não deixou o navegador capturar essa fonte.'
        : `Não foi possível iniciar o compartilhamento: ${error.message || 'erro desconhecido'}`;
      logActivity(message, 'error'); showToast(message, 'error');
    } finally { if (id === state.captureId) { state.capturePending = false; render(); } }
  }

  function handleCaptureEnded(display) {
    if (state.display !== display) return;
    stopCapture({ notice: 'O compartilhamento foi encerrado pelo navegador.' });
  }

  function stopCapture({ notice = '', quiet = false } = {}) {
    if (!state.display && !state.out && !state.capturePending) return;
    state.captureId++; state.capturePending = false;
    if (state.recorder?.state === 'recording' && state.recordingSource === 'local') stopRecording();
    detachOutgoing();
    state.display?.getTracks().forEach(track => track.stop());
    state.display = null; state.out = null;
    disableMic(); closeMixer();
    state.stats = { width: 0, height: 0, fps: 0 };
    refreshStage();
    if (!quiet) logActivity('Transmissão encerrada', '');
    if (notice) showToast(notice);
    render();
  }

  function refreshStageStats() {
    const track = state.out?.getVideoTracks()[0]; if (!track) return;
    const settings = track.getSettings ? track.getSettings() : {};
    state.stats = { width: Math.round(settings.width || 0), height: Math.round(settings.height || 0), fps: null };
  }

  async function applyLiveConstraints() { // qualidade e fps valem na hora, sem pedir nova captura
    const track = state.out?.getVideoTracks()[0]; if (!track) return;
    const constraints = videoConstraints({ quality: prefs.quality, fps: prefs.fps, cursor: prefs.cursor, source: prefs.source });
    try { await track.applyConstraints({ width: constraints.width, height: constraints.height, frameRate: constraints.frameRate }); track.contentHint = prefs.fps >= 30 ? 'motion' : 'detail'; refreshStageStats(); }
    catch { showToast('O navegador não aceitou mudar a qualidade durante a transmissão. A mudança vale na próxima captura.'); }
    if (state.rtc) applySenderParams(state.rtc); render();
  }

  // ---------- gravação ----------
  function startRecording() {
    const source = recordSource();
    if (!source || !source.getVideoTracks().length) { showToast('Inicie ou assista a uma transmissão antes de gravar.', 'error'); return; }
    const used = state.recordings.reduce((sum,item) => sum + item.blob.size,0);
    if (state.recorder) return;
    if (state.recordings.length >= MAX_RECORDINGS || used >= MAX_BYTES) {
      showToast('Limite da sessão atingido. Baixe as gravações antes de recarregar.', 'error'); return;
    }
    if (typeof MediaRecorder === 'undefined') { showToast('Este navegador não consegue gravar vídeo.', 'error'); return; }
    const mimeType = pickMime(prefs.format, type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) { showToast('Não há formato WebM compatível neste navegador.', 'error'); return; }
    if ((prefs.format.includes('vp9') && !mimeType.includes('vp9')) || (prefs.format.includes('vp8') && !mimeType.includes('vp8')))
      showToast('Usando outro formato WebM compatível com este navegador.');
    const chunks = []; let recorder; let bytes = used;
    try { recorder = new MediaRecorder(source, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: bitrateFor(prefs.quality), audioBitsPerSecond: 128000 }); recorder.start(1000); }
    catch (error) { showToast(`Não foi possível iniciar a gravação: ${error.message}`, 'error'); logActivity(`Falha na gravação: ${error.message}`, 'error'); return; }
    recorder.ondataavailable = event => {
      if (!event.data?.size) return;
      chunks.push(event.data); bytes += event.data.size;
      if (bytes >= MAX_BYTES && state.recorder === recorder && recorder.state === 'recording') {
        stopRecording(); showToast('Limite de 256 MiB atingido. A gravação foi finalizada.');
      }
    };
    recorder.onerror = event => { if (state.recorder === recorder) stopRecording(); showToast(`Erro na gravação: ${event.error?.message || 'desconhecido'}`, 'error'); };
    const startedAt = Date.now();
    recorder.onstop = () => finishRecording(recorder, chunks, startedAt);
    state.recorder = recorder; state.recStart = startedAt; state.recordingSource = state.out ? 'local' : 'remote';
    logActivity('Gravação iniciada', ''); render();
  }
  function stopRecording() {
    const recorder = state.recorder; if (!recorder || recorder.state === 'inactive') return;
    try { recorder.stop(); } catch { showToast('O navegador não finalizou a gravação.', 'error'); state.recorder = null; state.recordingSource = null; }
    render();
  }
  function finishRecording(recorder, chunks, startedAt) {
    if (state.recorder === recorder) { state.recorder = null; state.recordingSource = null; }
    const type = chunks[0]?.type || recorder.mimeType || 'video/webm';
    const blob = new Blob(chunks, { type });
    if (!blob.size) { showToast('A gravação ficou vazia e foi descartada.', 'error'); logActivity('Gravação vazia descartada', 'error'); render(); return; }
    const stamp = new Date(startedAt); const pad = n => String(n).padStart(2, '0');
    const name = `zyz-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}.${type.includes('mp4') ? 'mp4' : 'webm'}`;
    state.recordings.unshift({ blob, name, at: startedAt, seconds: (Date.now() - startedAt) / 1000 });
    logActivity(`Gravação finalizada · ${formatBytes(blob.size)}`, 'ok'); showToast('Gravação pronta. Clique em Baixar.', 'success'); render(); renderRecordingsList();
  }
  function downloadRecording(recording = state.recordings[0]) {
    if (!recording) { showToast('Ainda não existe uma gravação para baixar.', 'error'); return; }
    const anchor = document.createElement('a');
    try {
      const url = URL.createObjectURL(recording.blob);
      downloads.add(url);
      setTimeout(() => { if (downloads.delete(url)) URL.revokeObjectURL(url); }, 30000);
      anchor.href = url; anchor.download = recording.name; document.body.append(anchor); anchor.click();
    } catch { showToast('Download indisponível. Verifique o espaço e tente de novo.', 'error'); }
    finally { anchor.remove(); }
  }
  function renderRecordingsList() {
    els.recordingsList.replaceChildren();
    if (!state.recordings.length) { const empty = document.createElement('p'); empty.className = 'list-empty'; empty.textContent = 'Nenhuma gravação nesta sessão.'; els.recordingsList.append(empty); return; }
    state.recordings.forEach((recording, index) => {
      const row = document.createElement('div'); row.className = 'recording-row';
      const info = document.createElement('div'); const title = document.createElement('b'); title.textContent = recording.name;
      const meta = document.createElement('small'); meta.textContent = `${formatBytes(recording.blob.size)} · ${formatTime(recording.seconds)}`; info.append(title, meta);
      const download = document.createElement('button'); download.type = 'button'; download.className = 'secondary-button compact'; download.textContent = 'Baixar'; download.addEventListener('click', () => downloadRecording(recording));
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'text-button'; remove.textContent = 'Remover';
      remove.addEventListener('click', () => { state.recordings.splice(index, 1); render(); renderRecordingsList(); });
      row.append(info, download, remove); els.recordingsList.append(row);
    });
  }

  // ---------- sinalização ----------
  function roomInvite(roomId) { return `${location.origin}${location.pathname}#room=${encodeURIComponent(roomId)}`; }
  function setRoomUrl(roomId) { history.replaceState({}, '', `${location.pathname}#room=${encodeURIComponent(roomId)}`); }
  function clearRoomUrl() { history.replaceState({}, '', location.pathname); }

  function sendSignal(message) {
    if (!state.roomId || !state.clientId) return;
    const roomId = state.roomId; const clientId = state.clientId; const generation = state.sigGen;
    state.sendChain = state.sendChain.then(async () => {
      if (message.pair && message.pair !== state.rtc?.pair) return; // mensagem de uma conexão que já acabou
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (generation !== state.sigGen || (message.pair && message.pair !== state.rtc?.pair)) return;
        try {
          const response = await fetch('/signal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId, clientId, message }) });
          if (response.status === 204) return;
          if (response.status === 404) { if (state.roomId === roomId) scheduleSignalRetry(state.sigGen, 0); return; } // o servidor não nos conhece mais: entra de novo
          if (response.status === 400 || response.status === 413) return;
          throw new Error(`Servidor respondeu ${response.status}`);
        } catch (error) {
          if (attempt === 3) { const now = Date.now(); if (now - state.lastSignalFailureAt > 5000) { state.lastSignalFailureAt = now; showToast('A conexão com a sala está instável. Tentando de novo…', 'error'); logActivity(`Falha de sinalização: ${error.message}`, 'error'); } return; }
          await sleep(300 * 2 ** attempt);
        }
      }
    }).catch(() => { if (generation === state.sigGen) showToast('Falha ao enviar atualização da sala.', 'error'); });
  }

  function closeSignaling() {
    state.sigGen += 1; state.sendChain = Promise.resolve(); clearTimeout(state.stableTimer); clearTimeout(state.sigTimer); state.sigTimer = null;
    if (state.es) { state.es.onopen = state.es.onmessage = state.es.onerror = null; state.es.close(); }
    state.es = null; state.signalOnline = false;
  }

  function connectSignaling() {
    closeSignaling(); state.signalFailed = false;
    const gen = state.sigGen; const roomId = state.roomId;
    const url = new URL('/signal', location.origin);
    url.search = new URLSearchParams({ room: roomId, role: state.role || 'guest', clientId: state.clientId, name: state.name }).toString();
    const es = new EventSource(url); state.es = es;
    es.onopen = () => { if (gen !== state.sigGen) return; state.signalOnline = true; state.stableTimer = setTimeout(() => { if (gen === state.sigGen && state.signalOnline) state.sigRetries = 0; },30000); els.roomStatus.textContent = 'Conectado à sala'; render(); };
    es.onmessage = event => { if (gen !== state.sigGen) return; let message; try { message = JSON.parse(event.data); } catch { return; } handleServerEvent(message); };
    es.onerror = () => {
      if (gen !== state.sigGen) return;
      state.signalOnline = false; els.roomStatus.textContent = 'Reconectando à sala…'; render();
      es.close(); scheduleSignalRetry(gen);
    };
  }
  function scheduleSignalRetry(gen, forcedDelay) {
    if (gen !== state.sigGen || !state.roomId) return;
    clearTimeout(state.sigTimer);
    if (state.sigRetries >= 6) {
      state.creatingRoom = false;
      closeSignaling(); state.signalFailed = true;
      stopCapture({ quiet:true }); destroyPeer(); state.peer = null; clearStage();
      els.roomStatus.textContent = 'Conexão perdida. Tente novamente.'; render(); return;
    }
    const delay = forcedDelay ?? Math.min(1000 * 2 ** state.sigRetries, 15000); state.sigRetries += 1;
    if (state.sigRetries === 3) showToast('O servidor demora a responder. Se ele estiver acordando, aguarde alguns segundos.');
    state.sigTimer = setTimeout(() => { if (gen === state.sigGen && state.roomId) connectSignaling(); }, delay);
  }
  function reconnectNow() { if (state.roomId && !state.signalOnline && !state.signalFailed) connectSignaling(); }
  window.addEventListener('online', reconnectNow);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') {
      reconnectNow(); state.frameSample = null;
      if (video.srcObject && video.paused && !state.needsGesture) playVideo();
    } });

  function handleServerEvent(message) {
    switch (message.type) {
      case 'joined': onJoined(message); break;
      case 'peer-joined': case 'peer-present': onPeer(message); break;
      case 'peer-left': onPeerLeft(message); break;
      case 'presence': onPresence(message); break;
      case 'description': case 'candidate': onRtcSignal(message); break;
      case 'error': onServerError(message); break;
      default: break;
    }
  }
  function onJoined(message) {
    state.creatingRoom = false;
    destroyPeer(); state.peer = null; state.pairPending = null; state.earlySignals = []; state.lastPresenceKey = '';
    els.roomStatus.textContent = 'Conectado à sala';
    if (state.announcedRoom !== state.roomId) { state.announcedRoom = state.roomId; logActivity(state.role === 'host' ? `Sala ${state.roomId} criada` : `Você entrou na sala ${state.roomId}`, 'ok'); }
    refreshStage(); render();
  }
  function onServerError(message) {
    state.creatingRoom = false;
    showToast(message.message || 'Erro na sala.', 'error'); logActivity(message.message || 'Erro na sala', 'error');
    els.roomStatus.textContent = message.message || 'Erro na sala';
    if (message.code === 'room-full') leaveRoom({ quiet: true });
  }
  function onPeer(message) {
    const info = message.peer || { id: '', name: message.name, role: message.role, state: 'idle' };
    state.peer = { id: info.id, name: lib.cleanName(info.name), role: info.role, state: info.state || 'idle', audio: Boolean(info.audio) };
    logActivity(`${state.peer.name} entrou na sala`, 'ok'); startPair(message.pair); render();
  }
  function onPeerLeft(message) {
    if (!state.peer || (message.id && message.id !== state.peer.id)) return;
    logActivity(`${state.peer.name} saiu da sala`, ''); state.peer = null; state.pairPending = null; destroyPeer(); refreshStage(); render();
  }
  function onPresence(message) {
    if (!state.peer || message.from !== state.peer.id) return;
    const previous = state.peer.state; const previousName = state.peer.name;
    state.peer.name = lib.cleanName(message.name, state.peer.name); state.peer.state = message.state || 'idle'; state.peer.audio = Boolean(message.audio);
    if (previousName !== state.peer.name) logActivity(`${previousName} agora se chama ${state.peer.name}`, '');
    if (previous !== state.peer.state) {
      if (state.peer.state === 'sharing') {
        logActivity(`${state.peer.name} começou a transmitir`, 'ok');
        if (state.out || state.capturePending) { stopCapture({ notice: `${state.peer.name} começou a transmitir ao mesmo tempo. Sua transmissão foi encerrada.`, quiet: true }); }
      }
      if (previous === 'sharing' && state.peer.state !== 'sharing') {
        logActivity(`${state.peer.name} parou de transmitir`, ''); if (state.recorder && state.recordingSource === 'remote') stopRecording();
        if (!state.out) clearStage();
      }
      if (state.peer.state === 'sharing' && !state.out && !state.viewingPaused && state.rtc?.remoteStream.getVideoTracks().length) refreshStage();
    }
    render();
  }

  // ---------- WebRTC (negociação perfeita) ----------
  async function loadRtcConfig() {
    if (state.rtcConfig) return state.rtcConfig;
    try { const response = await fetch('/config', { cache: 'no-store' }); if (!response.ok) throw new Error(`Servidor respondeu ${response.status}`); state.rtcConfig = await response.json(); }
    catch (error) { state.rtcConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }; logActivity('Configuração de rede indisponível; usando STUN básico', 'error'); }
    return state.rtcConfig;
  }

  function destroyPeer() {
    const ctx = state.rtc; state.rtc = null;
    if (!ctx) return;
    ctx.closed = true; ctx.timers.forEach(timer => clearTimeout(timer)); ctx.timers.clear();
    const { pc } = ctx;
    pc.onicecandidate = pc.onnegotiationneeded = pc.ontrack = pc.onconnectionstatechange = pc.oniceconnectionstatechange = pc.ondatachannel = null;
    try { ctx.channel?.close(); } catch { /* canal já fechado */ }
    ctx.remoteStream.getTracks().forEach(track => { try { track.stop(); } catch { /* sem efeito */ } ctx.remoteStream.removeTrack(track); });
    try { pc.close(); } catch { /* já fechada */ }
    if (video.srcObject === ctx.remoteStream) clearStage();
    if (state.recorder && state.recordingSource === 'remote') stopRecording();
  }

  async function startPair(pair) {
    destroyPeer(); state.pairPending = pair;
    const config = await loadRtcConfig();
    if (state.pairPending !== pair || !state.peer) return; // o par mudou enquanto carregávamos a configuração
    const polite = state.clientId > state.peer.id;
    const pc = new RTCPeerConnection(config);
    const ctx = { pair, gen: ++state.rtcGen, pc, polite, makingOffer: false, ignoreOffer: false, pending: [], queue: Promise.resolve(), remoteStream: new MediaStream(), senders: { video: null, audio: null }, conn: 'connecting', restarts: 0, timers: new Set(), channel: null, closed: false, everConnected: false };
    state.rtc = ctx;
    const live = () => state.rtc === ctx && !ctx.closed; // toda callback confere: conexão antiga não mexe em nada

    pc.onicecandidate = event => { if (live() && event.candidate) sendSignal({ type: 'candidate', pair, candidate: event.candidate.toJSON() }); };
    pc.onnegotiationneeded = async () => {
      if (!live()) return;
      try {
        ctx.makingOffer = true; await pc.setLocalDescription();
        if (live()) { sendSignal({ type: 'description', pair, description: pc.localDescription.toJSON() }); applySenderParams(ctx); }
      } catch (error) { rtcError(ctx, error); } finally { ctx.makingOffer = false; }
    };
    pc.ontrack = event => { if (!live()) return; onRemoteTrack(ctx, event.track); };
    pc.onconnectionstatechange = () => onConnectionState(ctx); pc.oniceconnectionstatechange = () => onConnectionState(ctx);
    pc.ondatachannel = event => { if (live()) ctx.channel = event.channel; };
    if (!polite) ctx.channel = pc.createDataChannel('zyz'); // abre a conexão antes de alguém compartilhar
    schedule(ctx, 15000, () => { if (ctx.conn !== 'connected') restartIce(ctx); });

    if (state.out) attachOutgoing(ctx);
    const early = state.earlySignals.filter(message => message.pair === pair); state.earlySignals = [];
    early.forEach(message => queueSignal(ctx, message));
    render();
  }

  function schedule(ctx, ms, callback) {
    const timer = setTimeout(() => { ctx.timers.delete(timer); if (state.rtc === ctx && !ctx.closed) callback(); }, ms); ctx.timers.add(timer);
  }
  function rtcError(ctx, error) {
    if (state.rtc !== ctx || ctx.closed) return;
    if (ctx.lastError === error.name && performance.now() - ctx.errorTime < 5000) return;
    ctx.lastError = error.name; ctx.errorTime = performance.now();
    showToast('Falha na conexão de mídia. Se persistir, entre novamente na sala.', 'error');
  }

  function onRtcSignal(message) {
    const ctx = state.rtc;
    if (!ctx) { if (message.pair && message.pair === state.pairPending) state.earlySignals.push(message); return; }
    if (message.pair !== ctx.pair) return; // veio de uma conexão antiga
    queueSignal(ctx, message);
  }
  function queueSignal(ctx, message) { ctx.queue = ctx.queue.then(() => processSignal(ctx, message)).catch(error => rtcError(ctx, error)); }

  async function processSignal(ctx, message) {
    if (state.rtc !== ctx || ctx.closed) return;
    const { pc } = ctx;
    if (message.type === 'description') {
      const { description } = message;
      const collision = description.type === 'offer' && (ctx.makingOffer || pc.signalingState !== 'stable');
      ctx.ignoreOffer = !ctx.polite && collision;
      if (ctx.ignoreOffer) return;
      await pc.setRemoteDescription(description);
      await flushCandidates(ctx);
      if (description.type === 'offer') {
        await pc.setLocalDescription();
        if (state.rtc === ctx && !ctx.closed) sendSignal({ type: 'description', pair: ctx.pair, description: pc.localDescription.toJSON() });
      }
    } else if (message.type === 'candidate') {
      if (!pc.remoteDescription) { ctx.pending.push(message.candidate); return; } // chegou antes da descrição: guarda
      try { await pc.addIceCandidate(message.candidate); } catch { /* candidato atrasado de uma negociação anterior: inofensivo, a conexão não depende dele */ }
    }
  }
  async function flushCandidates(ctx) {
    const list = ctx.pending; ctx.pending = [];
    for (const candidate of list) { try { await ctx.pc.addIceCandidate(candidate); } catch { /* idem: candidato que já não vale */ } }
  }

  function onRemoteTrack(ctx, track) {
    if (!ctx.remoteStream.getTracks().includes(track)) ctx.remoteStream.addTrack(track);
    if (track.kind === 'video' && !state.out && !state.viewingPaused && state.peer?.state === 'sharing') showRemote(ctx);
  }

  function setConn(ctx, value) {
    if (ctx.conn === value) return;
    const previous = ctx.conn; ctx.conn = value;
    if (value === 'connected') { ctx.everConnected = true; logActivity(previous === 'reconnecting' ? 'Conexão restabelecida' : 'Conexão direta estabelecida', 'ok'); applySenderParams(ctx); }
    else if (value === 'reconnecting') logActivity('Conexão instável. Reconectando…', 'warn');
    else if (value === 'failed') logActivity('Não foi possível conectar com a outra pessoa', 'error');
    render();
  }
  function onConnectionState(ctx) {
    if (state.rtc !== ctx || ctx.closed) return;
    const { pc } = ctx;
    const connectionState = pc.connectionState; const iceState = pc.iceConnectionState;
    if (connectionState === 'connected' || iceState === 'connected' || iceState === 'completed') { ctx.restarts = 0; setConn(ctx, 'connected'); }
    else if (connectionState === 'failed' || iceState === 'failed') { if (ctx.conn !== 'failed') { setConn(ctx, 'reconnecting'); restartIce(ctx); } }
    else if (connectionState === 'disconnected' || iceState === 'disconnected') { setConn(ctx, 'reconnecting'); schedule(ctx, 2500, () => { if (pc.connectionState !== 'connected' && pc.iceConnectionState !== 'connected') restartIce(ctx); }); }
    else if (connectionState === 'connecting' && ctx.conn !== 'reconnecting') setConn(ctx, 'connecting');
  }
  function restartIce(ctx) {
    if (state.rtc !== ctx || ctx.closed) return;
    ctx.restarts += 1;
    if (ctx.restarts > MAX_RESTARTS) { stopCapture({quiet:true}); clearStage(); setConn(ctx, 'failed'); return; }
    try { ctx.pc.restartIce(); } catch (error) { rtcError(ctx, error); }
    schedule(ctx, 7000, () => { if (ctx.conn !== 'connected') restartIce(ctx); });
  }

  function attachOutgoing(ctx) {
    if (!state.out || state.rtc !== ctx) return;
    const tracks = { video: state.out.getVideoTracks()[0], audio: state.out.getAudioTracks()[0] };
    for (const kind of ['video', 'audio']) {
      const track = tracks[kind]; if (!track) continue;
      if (ctx.senders[kind]) ctx.senders[kind].replaceTrack(track).catch(error => rtcError(ctx, error));
      else ctx.senders[kind] = ctx.pc.addTrack(track, state.out);
    }
    applySenderParams(ctx);
  }
  function detachOutgoing() {
    const ctx = state.rtc;
    if (!ctx) return;
    Object.values(ctx.senders).forEach(sender => {
      if (sender) sender.replaceTrack(null).catch(error => rtcError(ctx,error));
    });
  }
  async function applySenderParams(ctx) {
    const sender = ctx.senders.video; if (!sender || ctx.closed || !state.out) return;
    try {
      const parameters = sender.getParameters();
      if (!parameters.encodings || !parameters.encodings.length) parameters.encodings = [{}];
      const encoding = parameters.encodings[0];
      encoding.maxBitrate = bitrateFor(prefs.quality); encoding.maxFramerate = prefs.fps;
      // Alguns capturadores mudam para um tamanho nativo maior depois de aceitar applyConstraints.
      const limit = videoConstraints(prefs);
      const size = video.srcObject === state.out && video.videoHeight
        ? { width: video.videoWidth, height: video.videoHeight }
        : state.out.getVideoTracks()[0]?.getSettings();
      encoding.scaleResolutionDownBy = Math.max(1, (size?.width || 0) / limit.width.max, (size?.height || 0) / limit.height.max);
      parameters.degradationPreference = prefs.fps >= 30 ? 'maintain-framerate' : 'maintain-resolution';
      await sender.setParameters(parameters);
    } catch (error) {
      if (state.rtc === ctx && !ctx.closed && state.out && ctx.conn === 'connected' &&
          ctx.pc.signalingState === 'stable' && error.name !== 'InvalidStateError')
        showToast('O navegador não aceitou o limite de envio. Confira a resolução no destino.', 'error');
    }
  }

  function pollStats() {
    const stream = video.srcObject;
    if (!stream || !state.stageHasFrames) return;
    const quality = video.getVideoPlaybackQuality?.();
    const current = {
      id: stream.getVideoTracks()[0]?.id,
      time: performance.now(),
      frames: quality ? quality.totalVideoFrames - quality.droppedVideoFrames : null
    };
    state.stats = { width: video.videoWidth, height: video.videoHeight, fps: lib.frameRate(state.frameSample, current) };
    state.frameSample = current;
    renderStats(); renderBadges();
  }

  // ---------- salas ----------
  function enterRoom(rawCode, role) {
    const roomId = cleanRoom(rawCode);
    if (!isValidRoom(roomId)) { showToast('Digite um código de sala válido (de 4 a 12 letras ou números).', 'error'); return false; }
    if (state.roomId === roomId && state.es) return true;
    if (state.roomId) leaveRoom({ quiet: true });
    state.roomId = roomId; state.role = role; state.peer = null; state.announcedRoom = null; state.sigRetries = 0;
    setRoomUrl(roomId); els.roomStatus.textContent = 'Conectando à sala…'; connectSignaling(); render(); return true;
  }
  function createRoom(event) {
    if (state.creatingRoom || (state.roomId && event?.detail > 1)) return;
    state.creatingRoom = enterRoom(generateRoomCode(), 'host');
    if (state.creatingRoom) showToast('Criando sala…');
  }
  function fixedRoomCode() {
    const code = cleanRoom(readStorage(FIXED_ROOM_KEY) || '');
    return isValidRoom(code) ? code : '';
  }
  function createFixedRoom() {
    let code = fixedRoomCode();
    if (!code) {
      code = generateRoomCode();
      writeStorage(FIXED_ROOM_KEY, code);
    }
    enterRoom(code, 'host');
    showToast('Sala fixa pronta. O código e o link não mudam neste navegador.', 'success');
  }
  function leaveRoom({ quiet = false } = {}) {
    if (!state.roomId) return;
    const leaving = state.roomId;
    state.creatingRoom = false;
    stopCapture({ quiet: true });
    closeSignaling(); destroyPeer();
    state.signalFailed = false; state.roomId = null; state.role = null; state.peer = null; state.pairPending = null; state.earlySignals = []; state.viewingPaused = false; state.announcedRoom = null; state.lastPresenceKey = '';
    clearRoomUrl(); els.roomStatus.textContent = 'Nenhuma sala conectada';
    if (!state.out) clearStage(); else showLocal();
    if (!quiet) logActivity(`Você saiu da sala ${leaving}`, '');
    render();
  }
  async function copyInvite() {
    const link = els.inviteLink.value;
    if (!state.roomId || !link) { showToast('Crie ou entre em uma sala antes de copiar o link.', 'error'); return; }
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
      else { els.inviteBox.hidden = false; els.inviteLink.focus(); els.inviteLink.select(); if (!document.execCommand('copy')) throw new Error('cópia bloqueada'); }
      showToast('Link da sala copiado.', 'success'); logActivity('Link da sala copiado', '');
    } catch (error) {
      els.inviteBox.hidden = false; els.inviteLink.focus(); els.inviteLink.select();
      showToast('Não consegui copiar sozinho. O link está selecionado: use Ctrl+C.', 'error');
    }
  }
  function inviteFriend() { if (!state.roomId) { createRoom(); return; } void copyInvite(); }

  function toggleViewing() {
    if (state.viewingPaused) { state.viewingPaused = false; setReceivers('recvonly'); if (state.peer?.state === 'sharing' && state.rtc) { refreshStage(); } logActivity('Você voltou a assistir', ''); }
    else { state.viewingPaused = true; setReceivers('inactive'); clearStage(); logActivity('Você parou de assistir', ''); }
    render();
  }
  function setReceivers(direction) { // pausar de verdade: o transmissor para de enviar para você
    const ctx = state.rtc; if (!ctx || state.out) return;
    ctx.pc.getTransceivers().forEach(transceiver => { if (transceiver.receiver && transceiver.mid !== null && transceiver.direction !== 'stopped') { try { transceiver.direction = direction; } catch { /* ainda não negociado */ } } });
  }

  // ---------- painéis móveis ----------
  function setDrawer(name, open) {
    els.appShell.classList.toggle(`${name}-open`, open);
    const other = name === 'sidebar' ? 'members' : 'sidebar'; if (open) els.appShell.classList.remove(`${other}-open`);
    els.scrim.hidden = !els.appShell.classList.contains('sidebar-open') && !els.appShell.classList.contains('members-open'); render();
  }

  // ---------- eventos ----------
  els.nameForm.addEventListener('submit', event => { event.preventDefault(); if (saveName(els.displayNameInput.value)) { unlockApp(); initRoomFromUrl(); } });
  els.shareButton.addEventListener('click', () => (state.out || state.capturePending ? stopCapture({ notice: 'Transmissão encerrada.' }) : startCapture()));
  els.recordButton.addEventListener('click', () => (state.recorder?.state === 'recording' ? stopRecording() : startRecording()));
  els.downloadButton.addEventListener('click', () => downloadRecording());
  els.micButton.addEventListener('click', toggleMic);
  els.systemAudioButton.addEventListener('click', () => toggleSystemAudio());
  els.soundButton.addEventListener('click', () => enableSound(true));
  els.viewButton.addEventListener('click', toggleViewing);
  els.pipButton.addEventListener('click', togglePip);
  els.fullscreenButton.addEventListener('click', toggleFullscreen);
  els.retryButton.addEventListener('click', () => { if (!state.roomId) return; state.sigRetries = 0; connectSignaling(); showToast('Tentando conectar de novo…'); });
  els.inviteFriendButton.addEventListener('click', inviteFriend);
  els.roomChip.addEventListener('click', copyInvite);
  els.copyInviteButton.addEventListener('click', copyInvite);
  els.createRoomButton.addEventListener('click', createRoom);
  els.fixedRoomButton.addEventListener('click', createFixedRoom);
  els.railCreateRoom.addEventListener('click', createRoom);
  els.joinRoomButton.addEventListener('click', () => enterRoom(els.roomInput.value, 'guest'));
  els.roomInput.addEventListener('keydown', event => { if (event.key === 'Enter') enterRoom(els.roomInput.value, 'guest'); });
  els.roomInput.addEventListener('input', () => { els.roomInput.value = cleanRoom(els.roomInput.value); });
  els.leaveRoomButton.addEventListener('click', () => leaveRoom());
  els.stageChannel.addEventListener('click', () => { setDrawer('sidebar', false); els.stageShell.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
  els.railBrand.addEventListener('click', () => els.stageShell.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  els.recordingsChannel.addEventListener('click', () => { renderRecordingsList(); setDrawer('sidebar', false); els.recordingsDialog.showModal(); });
  els.recordingsClose.addEventListener('click', () => els.recordingsDialog.close());
  const openSettings = () => { els.settingsNameInput.value = state.name; setDrawer('members', false); els.settingsDialog.showModal(); els.settingsNameInput.select(); };
  els.settingsButton.addEventListener('click', openSettings); els.editNameButton.addEventListener('click', openSettings);
  els.settingsCancel.addEventListener('click', () => els.settingsDialog.close());
  els.settingsForm.addEventListener('submit', event => { event.preventDefault(); if (saveName(els.settingsNameInput.value)) { els.settingsDialog.close(); showToast('Nome atualizado.', 'success'); } });
  els.menuButton.addEventListener('click', () => setDrawer('sidebar', !els.appShell.classList.contains('sidebar-open')));
  els.sidebarClose.addEventListener('click', () => setDrawer('sidebar', false));
  els.membersToggleButton.addEventListener('click', () => setDrawer('members', !els.appShell.classList.contains('members-open')));
  els.membersClose.addEventListener('click', () => setDrawer('members', false));
  els.scrim.addEventListener('click', () => { setDrawer('sidebar', false); setDrawer('members', false); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') { if (state.pseudoFullscreen) setPseudoFullscreen(false); setDrawer('sidebar', false); setDrawer('members', false); } });

  els.qualityOptions.addEventListener('click', event => { const button = event.target.closest('button'); if (!button) return; prefs.quality = Number(button.dataset.quality); savePrefs(); render(); if (state.out) applyLiveConstraints(); });
  els.fpsOptions.addEventListener('click', event => { const button = event.target.closest('button'); if (!button) return; prefs.fps = Number(button.dataset.fps); savePrefs(); render(); if (state.out) applyLiveConstraints(); });
  els.sourceSelect.addEventListener('change', () => { prefs.source = els.sourceSelect.value; savePrefs(); });
  els.cursorToggle.addEventListener('change', () => { prefs.cursor = els.cursorToggle.checked; savePrefs(); if (state.out) showToast('O cursor vale a partir da próxima captura.'); });
  els.systemAudioToggle.addEventListener('change', () => toggleSystemAudio(els.systemAudioToggle.checked));
  els.microphoneToggle.addEventListener('change', async () => {
    if (state.out) { if (els.microphoneToggle.checked) { if (await enableMic()) prefs.mic = true; } else { disableMic(); prefs.mic = false; } } else prefs.mic = els.microphoneToggle.checked;
    savePrefs(); render();
  });
  els.formatSelect.addEventListener('change', () => { prefs.format = els.formatSelect.value; savePrefs(); });
  window.addEventListener('hashchange', () => { const code = roomFromHash(); if (code && code !== state.roomId && els.nameGate.hidden) enterRoom(code, 'guest'); });
  window.addEventListener('beforeunload', event => {
    if (state.recorder?.state === 'recording') { event.preventDefault(); event.returnValue = ''; }
  });

  window.addEventListener('pagehide', () => {
    stopCapture({ quiet:true }); closeSignaling(); destroyPeer(); clearStage();
    for (const url of downloads) URL.revokeObjectURL(url);
    downloads.clear();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) reconnectNow(); });

  // ---------- início ----------
  function roomFromHash() { const value = new URLSearchParams(location.hash.replace(/^#/, '')).get('room'); return value ? cleanRoom(value) : ''; }
  function initRoomFromUrl() { const code = roomFromHash(); if (code && isValidRoom(code)) enterRoom(code, 'guest'); }

  function init() {
    const formats = supportedFormats(type => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type));
    [...els.formatSelect.options].forEach(option => { option.hidden = formats.length > 0 && !formats.includes(option.value); option.disabled = option.hidden; });
    if (!formats.includes(prefs.format) && formats.length) prefs.format = formats[0];
    els.stage.volume = 1; loadRtcConfig();
    renderRecordingsList(); render();
    const saved = readStorage(NAME_KEY);
    if (saved && lib.cleanName(saved, '')) { applyName(lib.cleanName(saved)); unlockApp(); initRoomFromUrl(); }
    else els.displayNameInput.focus();
  }
  init();
})();
