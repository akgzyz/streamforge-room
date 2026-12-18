const APP_NAME = 'zyz';
const DISPLAY_NAME_KEY = 'zyz-display-name';
const VOLUME_KEY = 'zyz-volume';
const $ = selector => document.querySelector(selector);

const state = {
  displayStream: null, micStream: null, mixedStream: null, audioContext: null,
  recorder: null, chunks: [], lastBlob: null, recordingStartedAt: 0, timerId: null,
  quality: 1080, fps: 60, roomId: null, role: null, clientId: null,
  signalSource: null, peerPresent: false, peerConnection: null, pendingCandidates: [],
  remoteStream: null, negotiating: false, renegotiate: false, rtcConfig: null,
  reconnectTimer: null, activityKeys: new Set(), activities: [], previewMuted: true,
  displayName: '', peerName: '', systemAudio: true, capturePending: false, lastSignalFailureAt: 0,
  reconnectAttempts: 0, controlsTimerId: null, viewingPaused: false
};

const els = {
  nameGate: $('#nameGate'), nameForm: $('#nameForm'), displayNameInput: $('#displayNameInput'), appShell: $('#appShell'), sidebarHelp: $('#sidebarHelp'), stageChannel: $('#stageChannel'), recordingsChannel: $('#recordingsChannel'), railBrand: document.querySelector('.rail-brand'),
  currentUserName: $('#currentUserName'), currentUserAvatar: $('#currentUserAvatar'), memberSelfName: $('#memberSelfName'), memberSelfAvatar: $('#memberSelfAvatar'), appNameSidebar: $('#appNameSidebar'), roomLabel: $('#roomLabel'),
  stage: $('#stage'), stageShell: $('#stageShell'), stageEmpty: $('#stageEmpty'), emptyTitle: $('#emptyTitle'), emptySubtitle: $('#emptySubtitle'),
  start: $('#startButton'), share: $('#shareButton'), end: $('#endButton'), record: $('#recordButton'), download: $('#downloadButton'),
  timer: $('#timer'), qualityBadge: $('#qualityBadge'), fpsBadge: $('#fpsBadge'), resolutionMetric: $('#resolutionMetric'), fpsMetric: $('#fpsMetric'),
  audioMetric: $('#audioMetric'), audioSub: $('#audioSub'), recordingMetric: $('#recordingMetric'), recordingSub: $('#recordingSub'),
  livePill: $('#livePill'), membersToggle: $('#membersToggleButton'), membersClose: $('#membersCloseButton'), sidebarStatus: $('#sidebarStatus'), youRole: $('#youRole'), youTag: $('#youTag'), previewStatus: $('#previewStatus'),
  stageModeLabel: $('#stageModeLabel'), recordingIndicator: $('#recordingIndicator'), activity: $('#activityList'), microphone: $('#microphone'), micState: $('#micState'),
  systemAudio: $('#systemAudio'), cursor: $('#cursorToggle'), source: $('#sourceSelect'), format: $('#formatSelect'), fpsRange: $('#fpsRange'), fpsValue: $('#fpsValue'),
  micButton: $('#micButton'), sidebarMicButton: $('#sidebarMicButton'), sidebarAudioButton: $('#sidebarAudioButton'), sidebarSettingsButton: $('#sidebarSettingsButton'), systemAudioButton: $('#systemAudioButton'), viewButton: $('#viewButton'), fullscreen: $('#fullscreenButton'),
  audioActivation: $('#audioActivation'), activateAudio: $('#activateAudio'), roomInput: $('#roomInput'), createRoom: $('#createRoomButton'), joinRoom: $('#joinRoomButton'),
  railCreateRoom: $('#railCreateRoom'), inviteFriend: $('#inviteFriendButton'), headerCopy: $('#headerCopyButton'), leaveRoom: $('#leaveRoomButton'), inviteBox: $('#inviteBox'), inviteLink: $('#inviteLink'), copyInvite: $('#copyInviteButton'),
  roomStatus: $('#roomStatus'), membersTitle: $('#membersTitle'), guestMember: $('#guestMember'), guestName: $('#guestName'), guestState: $('#guestState'),
  clearLog: $('#clearLogButton'), theme: $('#themeButton'), toastRegion: $('#toastRegion')
};

function showToast(message, kind = '') { const toast = document.createElement('div'); toast.className = `toast ${kind}`; toast.textContent = message; els.toastRegion.append(toast); setTimeout(() => toast.remove(), 4200); }
function formatTime(seconds) { const h = String(Math.floor(seconds / 3600)).padStart(2, '0'); const m = String(Math.floor(seconds / 60) % 60).padStart(2, '0'); const s = String(seconds % 60).padStart(2, '0'); return `${h}:${m}:${s}`; }
function updateTimer() { els.timer.textContent = formatTime(Math.floor((Date.now() - state.recordingStartedAt) / 1000)); }
function logActivity(message, icon = '•', key = message) {
  if (state.activityKeys.has(key)) return;
  state.activityKeys.add(key); state.activities.unshift({ message, icon, time: 'agora' }); state.activities = state.activities.slice(0, 50);
  els.activity.replaceChildren();
  if (!state.activities.length) { const empty = document.createElement('div'); empty.className = 'activity-empty'; empty.textContent = 'Nenhuma atividade ainda.'; els.activity.append(empty); return; }
  for (const item of state.activities) { const row = document.createElement('div'); row.className = 'activity-item'; const icon = document.createElement('span'); icon.className = 'activity-icon'; icon.textContent = item.icon; const text = document.createElement('span'); text.textContent = item.message; const time = document.createElement('time'); time.textContent = item.time; row.append(icon, text, time); els.activity.append(row); }
}
function setStatus(text, active = false) { els.livePill.classList.toggle('live', active); els.livePill.querySelector('span').textContent = text; els.sidebarStatus.textContent = text; els.youRole.textContent = text; }
function initials(name) { return name.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase() || 'V'; }
function applyDisplayName(name) { state.displayName = name; const short = initials(name); document.title = `${APP_NAME} — Sala de transmissão`; els.appNameSidebar.textContent = APP_NAME; els.currentUserName.textContent = name; els.currentUserAvatar.textContent = short; els.memberSelfName.textContent = name; els.memberSelfAvatar.textContent = short; }
function unlockApp() { els.nameGate.hidden = true; els.appShell.dataset.locked = 'false'; }
function saveDisplayName(event) { event.preventDefault(); const name = els.displayNameInput.value.trim().replace(/\s+/g, ' ').slice(0, 24); if (!name) return; localStorage.setItem(DISPLAY_NAME_KEY, name); applyDisplayName(name); unlockApp(); initializeRoomFromUrl(); }
function setRoomPresence(text, connected = false, name = state.peerName || 'Pessoa na sala') { els.guestState.textContent = text; els.guestName.textContent = connected ? name : 'Aguardando alguém'; els.guestMember.classList.toggle('waiting', !connected); els.membersTitle.textContent = `Membros — ${state.peerPresent ? 2 : 1}`; }
function setMembersPanelOpen(open) { els.appShell.classList.toggle('members-open', open); els.membersToggle.setAttribute('aria-expanded', String(open)); }
function toggleMembersPanel() { setMembersPanelOpen(!els.appShell.classList.contains('members-open')); }
function focusStage() { els.stageShell.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
function showHelp() { showToast('Escolha a qualidade, clique em Compartilhar tela e confirme áudio no seletor do navegador.'); }
function showRecordings() { els.activity.closest('.activity-section')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); showToast(state.lastBlob ? 'A última gravação está pronta no botão Baixar.' : 'Nenhuma gravação foi criada nesta sessão.'); }
function openCaptureSettings() { document.querySelector('.capture-controls')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); showToast('Configurações de captura abertas na barra lateral.'); }
function syncStatus() {
  if (state.recorder?.state === 'recording') return setStatus('Gravando', true);
  if (state.displayStream) return setStatus('Ao vivo', true);
  if (state.remoteStream) return setStatus('Assistindo', true);
  if (state.roomId) return setStatus(state.peerPresent ? 'Aguardando transmissão' : 'Aguardando alguém entrar', false);
  setStatus('Pronto para transmitir', false);
}
function clearControlsTimer() { clearTimeout(state.controlsTimerId); state.controlsTimerId = null; }
function setStageControlsVisible(visible) { els.stageShell.classList.toggle('controls-hidden', !visible); }
function revealStageControls() {
  if (!els.stageShell.classList.contains('controls-autohide')) return;
  clearControlsTimer(); setStageControlsVisible(true);
  state.controlsTimerId = setTimeout(() => setStageControlsVisible(false), 2600);
}
function enableStageAutoHide() { els.stageShell.classList.add('controls-autohide'); revealStageControls(); }
function disableStageAutoHide() { clearControlsTimer(); els.stageShell.classList.remove('controls-autohide', 'controls-hidden'); }
function setStageEmpty(title = 'Sua prévia aparece aqui', subtitle = 'Compartilhe uma tela, janela ou aba para começar.') { disableStageAutoHide(); els.stageShell.classList.remove('has-media'); els.stage.srcObject = null; els.stageEmpty.hidden = false; els.emptyTitle.textContent = title; els.emptySubtitle.textContent = subtitle; els.audioActivation.hidden = true; els.viewButton.hidden = true; }
function showStageStream(stream, mode) {
  state.remoteStream = mode === 'remote' ? stream : null; state.viewingPaused = false; els.stage.srcObject = stream; els.stageShell.classList.add('has-media'); els.stageEmpty.hidden = true; els.viewButton.hidden = mode !== 'remote'; els.viewButton.textContent = '↗  Parar de assistir'; els.viewButton.setAttribute('aria-label', 'Parar de assistir'); els.viewButton.title = 'Parar de assistir'; enableStageAutoHide();
  els.stageModeLabel.textContent = mode === 'remote' ? 'TRANSMISSÃO AO VIVO' : 'PRÉVIA'; els.stage.muted = mode !== 'remote' || state.previewMuted; els.stage.volume = Number(localStorage.getItem(VOLUME_KEY) || 1);
  els.stage.play().then(() => { if (mode === 'remote') els.audioActivation.hidden = true; }).catch(error => {
    if (mode === 'remote') els.audioActivation.hidden = false;
    if (error?.name !== 'NotAllowedError') showToast('O vídeo foi recebido, mas o navegador não iniciou a reprodução automaticamente.', 'error');
  });
  syncStatus();
}
function formatQualitySettings(track) { const settings = track?.getSettings?.() || {}; const width = settings.width || state.quality * 16 / 9; const height = settings.height || state.quality; const fps = Math.round(settings.frameRate || state.fps); return { width: Math.round(width), height: Math.round(height), fps }; }
function updateCaptureMetrics() { const track = state.displayStream?.getVideoTracks()[0]; if (!track) return; const { width, height, fps } = formatQualitySettings(track); els.qualityBadge.textContent = `${width} × ${height}`; els.fpsBadge.textContent = `${fps} FPS`; els.resolutionMetric.textContent = `${width} × ${height}`; els.fpsMetric.textContent = `${fps} FPS`; }
function updateAudioMetrics() { const system = Boolean(state.displayStream?.getAudioTracks().length); const mic = Boolean(state.micStream?.getAudioTracks().length); const label = system && mic ? 'Sistema + mic' : system ? 'Sistema' : mic ? 'Microfone' : 'Desligado'; els.audioMetric.textContent = label; els.audioSub.textContent = label === 'Desligado' ? 'Nenhuma fonte' : 'Faixa mixada'; els.systemAudioButton.classList.toggle('active', system); els.micButton.classList.toggle('active', mic); }

function requestedVideo() { const heights = { 1080: [1920, 1080], 720: [1280, 720], 480: [854, 480] }; const [width, height] = heights[state.quality]; return { width: { ideal: width, max: 1920 }, height: { ideal: height, max: 1080 }, frameRate: { ideal: state.fps, max: state.fps }, cursor: els.cursor.checked ? 'always' : 'never' }; }
function addAudioTrack(stream, context, destination) { if (!stream?.getAudioTracks().length) return false; const source = context.createMediaStreamSource(stream); const gain = context.createGain(); gain.gain.value = 1; source.connect(gain).connect(destination); return true; }
async function prepareMixedStream() {
  if (!state.displayStream) return;
  if (state.audioContext) {
    const previousContext = state.audioContext; state.audioContext = null;
    try { await previousContext.close(); } catch (error) { showToast('Não foi possível liberar o áudio anterior.', 'error'); }
  }
  const mixed = new MediaStream(state.displayStream.getVideoTracks()); const sources = [state.displayStream, state.micStream].filter(Boolean);
  if (sources.some(stream => stream.getAudioTracks().length)) {
    const context = new AudioContext(); const destination = context.createMediaStreamDestination(); sources.forEach(stream => addAudioTrack(stream, context, destination)); destination.stream.getAudioTracks().forEach(track => mixed.addTrack(track)); state.audioContext = context;
    try { await context.resume(); } catch (error) { showToast('O áudio foi capturado, mas o navegador não ativou o mixer de áudio.', 'error'); }
  }
  state.mixedStream = mixed; updateAudioMetrics();
}
async function enableMicrophone() { if (state.micStream) return true; try { state.micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false }); els.micState.textContent = 'Microfone ativo'; return true; } catch (error) { els.microphone.checked = false; els.micState.textContent = 'Permissão negada'; logActivity('Permissão do microfone não concedida', '!', 'mic-denied'); showToast('Permissão do microfone não concedida.', 'error'); return false; } }
function disableMicrophone() { state.micStream?.getTracks().forEach(track => track.stop()); state.micStream = null; els.micState.textContent = 'Desativado'; }
function chooseMime() { const preferred = els.format.value === 'webm-vp8' ? 'video/webm;codecs=vp8,opus' : els.format.value === 'webm' ? 'video/webm' : 'video/webm;codecs=vp9,opus'; const options = [preferred, 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']; return options.find(type => MediaRecorder.isTypeSupported?.(type)) || ''; }
function bitrate() { return state.quality === 1080 ? 8000000 : state.quality === 720 ? 4500000 : 2500000; }

async function startCapture() {
  if (!navigator.mediaDevices?.getDisplayMedia) { showToast('Seu navegador não suporta captura de tela em HTTPS.', 'error'); return; }
  if (state.capturePending) return;
  state.capturePending = true; els.start.disabled = true; els.share.disabled = true; els.start.textContent = 'Aguardando seleção…'; els.share.textContent = 'Escolha uma fonte…';
  let display = null;
  try {
    const source = els.source.value; els.systemAudio.checked = true;
    display = await navigator.mediaDevices.getDisplayMedia({ video: requestedVideo(), audio: true, systemAudio: 'include', windowAudio: 'system', selfBrowserSurface: source === 'tab' ? 'include' : 'exclude', surfaceSwitching: 'include', preferCurrentTab: source === 'tab' });
    if (!display.getVideoTracks().length) throw new DOMException('Nenhuma fonte de vídeo foi selecionada.', 'NotFoundError');
    state.displayStream = display; const videoTrack = display.getVideoTracks()[0]; if (videoTrack) videoTrack.contentHint = 'detail'; videoTrack?.addEventListener('ended', handleCaptureEnded, { once: true });
    if (els.microphone.checked) await enableMicrophone(); await prepareMixedStream(); showStageStream(display, 'local'); updateCaptureMetrics(); els.share.innerHTML = '<span>■</span> Parar compartilhamento'; els.end.disabled = false; els.record.disabled = false; els.previewStatus.textContent = 'AO VIVO'; logActivity(`Captura iniciada em ${els.qualityBadge.textContent}`, '↗', `capture-start-${Date.now()}`);
    if (!display.getAudioTracks().length && !state.micStream) showToast('Vídeo iniciado. O navegador não entregou áudio para esta fonte; ative “Compartilhar com áudio” no seletor.', 'error'); else showToast('Captura iniciada com áudio solicitado.', 'success');
    if (state.peerPresent) await negotiatePublisher();
  } catch (error) {
    display?.getTracks().forEach(track => track.stop()); state.displayStream = null; state.mixedStream = null;
    const message = error?.name === 'NotAllowedError' || error?.name === 'AbortError' ? 'Seleção cancelada. Clique em Compartilhar tela e escolha uma fonte para continuar.' : error?.name === 'NotFoundError' ? 'Nenhuma fonte de tela foi encontrada.' : `Não foi possível iniciar o compartilhamento: ${error?.message || 'erro desconhecido'}`;
    logActivity(message, '!', `capture-error-${error?.name || 'unknown'}`); showToast(message, 'error');
  } finally {
    state.capturePending = false; els.share.disabled = false;
    if (!state.displayStream) { els.start.disabled = false; els.start.textContent = '▶  Começar captura'; els.share.innerHTML = '<span>▣</span> Compartilhar tela'; }
  }
}
function handleCaptureEnded() { if (state.recorder?.state === 'recording') stopRecording(); stopCapture(false); logActivity('Compartilhamento encerrado pelo navegador', '■', 'capture-ended'); showToast('O compartilhamento foi encerrado.', ''); }
function stopCapture(shouldLog = true) { if (state.recorder?.state === 'recording') stopRecording(); if (state.peerPresent) sendSignal({ type: 'stream-stopped' }); closePeer(); state.displayStream?.getTracks().forEach(track => track.stop()); disableMicrophone(); const previousContext = state.audioContext; state.audioContext = null; if (previousContext) previousContext.close().catch(error => showToast(`Não foi possível liberar o áudio: ${error.message}`, 'error')); state.displayStream = null; state.mixedStream = null; if (state.remoteStream) showStageStream(state.remoteStream, 'remote'); else setStageEmpty(); els.start.disabled = false; els.start.textContent = '▶  Começar captura'; els.share.disabled = false; els.share.innerHTML = '<span>▣</span> Compartilhar tela'; els.end.disabled = true; els.record.disabled = true; els.previewStatus.textContent = 'PRÉVIA'; els.qualityBadge.textContent = '1920 × 1080'; els.fpsBadge.textContent = `${state.fps} FPS`; els.resolutionMetric.textContent = '—'; els.fpsMetric.textContent = '—'; els.audioMetric.textContent = 'Desligado'; els.audioSub.textContent = 'Nenhuma fonte'; syncStatus(); if (shouldLog) logActivity('Transmissão encerrada', '■', 'capture-stopped'); }
function startRecording() { if (!state.mixedStream || !state.mixedStream.getVideoTracks().length) { showToast('Inicie a captura antes de gravar.', 'error'); return; } const mimeType = chooseMime(); try { state.recorder = new MediaRecorder(state.mixedStream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: bitrate(), audioBitsPerSecond: 128000 }); try { state.recorder.start(1000); } catch (error) { state.recorder = null; throw error; } } catch (error) { showToast(`Não foi possível iniciar a gravação: ${error.message}`, 'error'); logActivity(`Falha na gravação: ${error.message}`, '!', `record-error-${Date.now()}`); return; } state.chunks = []; state.lastBlob = null; els.download.disabled = true; state.recorder.ondataavailable = event => { if (event.data.size) state.chunks.push(event.data); }; state.recorder.onstop = finishRecording; state.recordingStartedAt = Date.now(); state.timerId = setInterval(updateTimer, 250); els.stageShell.classList.add('recording'); els.record.classList.add('active'); els.record.innerHTML = '<span>■</span> Parar'; els.previewStatus.textContent = 'GRAVANDO'; els.recordingMetric.textContent = 'Gravando'; els.recordingSub.textContent = mimeType || 'WebM'; syncStatus(); logActivity('Gravação iniciada', '●', `record-start-${Date.now()}`); }
function stopRecording() { if (!state.recorder || state.recorder.state === 'inactive') return; state.recorder.stop(); clearInterval(state.timerId); state.timerId = null; els.stageShell.classList.remove('recording'); els.record.classList.remove('active'); els.record.innerHTML = '<span>●</span> Gravar'; els.previewStatus.textContent = state.displayStream ? 'AO VIVO' : 'PRÉVIA'; syncStatus(); }
function finishRecording() { const mime = state.recorder?.mimeType || 'video/webm'; state.lastBlob = new Blob(state.chunks, { type: mime }); els.download.disabled = false; els.recordingMetric.textContent = `${(state.lastBlob.size / 1048576).toFixed(1)} MB`; els.recordingSub.textContent = 'Pronta para baixar'; logActivity(`Gravação finalizada • ${(state.lastBlob.size / 1048576).toFixed(1)} MB`, '✓', `record-finished-${Date.now()}`); }
function downloadRecording() { if (!state.lastBlob) { showToast('Ainda não existe uma gravação para baixar.', 'error'); return; } const url = URL.createObjectURL(state.lastBlob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `zyz-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); logActivity('Download iniciado', '↓', `download-${Date.now()}`); }

function randomRoomCode() { return Math.random().toString(36).slice(2, 8).toUpperCase(); }
function roomInvite(roomId) { return `${location.origin}${location.pathname}#room=${encodeURIComponent(roomId)}`; }
function setRoomUrl(roomId) { history.replaceState({}, '', `${location.pathname}#room=${encodeURIComponent(roomId)}`); }
function clearRoomUrl() { history.replaceState({}, '', location.pathname); }
function sendSignal(message) { if (!state.roomId || !state.clientId) return; fetch('/signal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roomId: state.roomId, clientId: state.clientId, message }) }).then(response => { if (!response.ok) throw new Error(`Servidor respondeu ${response.status}`); }).catch(error => { const now = Date.now(); if (now - state.lastSignalFailureAt > 4000) { state.lastSignalFailureAt = now; showToast('A conexão com a sala caiu. Tentando reconectar…', 'error'); logActivity(`Falha de sinalização: ${error.message}`, '!', 'signal-failure'); } }); }
async function loadRtcConfig() { if (state.rtcConfig) return state.rtcConfig; try { const response = await fetch('/config', { cache: 'no-store' }); if (!response.ok) throw new Error(`Servidor respondeu ${response.status}`); state.rtcConfig = await response.json(); } catch (error) { state.rtcConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }; showToast('Configuração avançada indisponível; usando conexão STUN básica.', 'error'); logActivity(`Configuração WebRTC indisponível: ${error.message}`, '!', 'rtc-config-failure'); } return state.rtcConfig; }
function closePeer() { clearTimeout(state.reconnectTimer); state.reconnectTimer = null; if (state.peerConnection) { state.peerConnection.ontrack = null; state.peerConnection.onicecandidate = null; state.peerConnection.onconnectionstatechange = null; state.peerConnection.oniceconnectionstatechange = null; state.peerConnection.close(); } state.peerConnection = null; state.pendingCandidates = []; state.negotiating = false; }
function scheduleReconnect() {
  if (!state.peerPresent || !state.roomId) return;
  clearTimeout(state.reconnectTimer); const delay = Math.min(1000 * (2 ** state.reconnectAttempts), 8000); state.reconnectAttempts = Math.min(state.reconnectAttempts + 1, 4);
  state.reconnectTimer = setTimeout(() => { if (state.mixedStream) void negotiatePublisher(true); else sendSignal({ type: 'request-offer' }); }, delay);
}
async function makePeerConnection() {
  const pc = new RTCPeerConnection(await loadRtcConfig()); state.peerConnection = pc;
  pc.onicecandidate = ({ candidate }) => { if (candidate) sendSignal({ type: 'ice-candidate', candidate }); };
  pc.ontrack = ({ streams }) => { if (!streams[0]) return; showStageStream(streams[0], 'remote'); els.emptyTitle.textContent = 'Aguardando transmissão'; els.emptySubtitle.textContent = 'O vídeo remoto aparecerá aqui.'; logActivity('Transmissão recebida na sala', '↙', 'remote-stream-received'); };
  pc.onconnectionstatechange = () => { const connected = ['connected', 'completed'].includes(pc.connectionState); if (connected) { state.reconnectAttempts = 0; state.peerPresent = true; setRoomPresence('Conectado', true, state.peerName); syncStatus(); } if (['failed', 'disconnected'].includes(pc.connectionState)) { setRoomPresence('Reconectando…'); scheduleReconnect(); } };
  pc.oniceconnectionstatechange = () => { if (['failed', 'disconnected'].includes(pc.iceConnectionState)) { setRoomPresence('Reconectando…'); scheduleReconnect(); } };
  return pc;
}
async function negotiatePublisher(iceRestart = false) {
  if (!state.peerPresent || !state.mixedStream) return;
  if (state.negotiating) { state.renegotiate = true; return; }
  state.negotiating = true; closePeer(); state.negotiating = true;
  try { const pc = await makePeerConnection(); state.mixedStream.getTracks().forEach(track => pc.addTrack(track, state.mixedStream)); const videoSender = pc.getSenders().find(sender => sender.track?.kind === 'video'); if (videoSender) { const parameters = videoSender.getParameters(); parameters.encodings = parameters.encodings?.length ? parameters.encodings : [{}]; parameters.encodings[0].maxBitrate = bitrate(); parameters.encodings[0].maxFramerate = state.fps; parameters.degradationPreference = 'maintain-resolution'; try { await videoSender.setParameters(parameters); } catch (error) { logActivity(`O navegador não aplicou o limite avançado de vídeo: ${error.message}`, '!', 'video-parameters-failure'); } } const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined); await pc.setLocalDescription(offer); sendSignal({ type: 'offer', offer }); } catch (error) { logActivity(`Falha ao conectar: ${error.message}`, '!', `peer-error-${Date.now()}`); showToast(`Falha ao conectar à transmissão: ${error.message}`, 'error'); } finally { state.negotiating = false; if (state.renegotiate) { state.renegotiate = false; negotiatePublisher(); } }
}
async function handleSignal(message) {
  if (message.type === 'error') { els.roomStatus.textContent = message.message; showToast(message.message, 'error'); logActivity(message.message, '!', `server-error-${message.message}`); return; }
  if (message.type === 'joined') { state.roomId = message.roomId; els.roomInput.value = message.roomId; els.roomLabel.textContent = `Sala ${message.roomId}`; els.inviteLink.value = roomInvite(message.roomId); els.inviteBox.hidden = false; els.roomStatus.textContent = state.role === 'host' ? 'Sala criada — envie o convite' : 'Você entrou na sala'; setRoomPresence(state.role === 'host' ? 'Aguardando alguém entrar' : 'Conectando ao transmissor'); els.youTag.textContent = state.role === 'host' ? 'TRANSMISSOR' : 'VOCÊ'; logActivity(state.role === 'host' ? `Sala ${message.roomId} criada` : `Entrou na sala ${message.roomId}`, '⌁', `room-${state.role}-${message.roomId}`); syncStatus(); return; }
  if (message.type === 'peer-joined' || message.type === 'peer-present') { state.peerPresent = true; state.peerName = message.name || 'Pessoa na sala'; setRoomPresence(state.role === 'host' ? 'Pessoa conectada' : 'Transmissor encontrado', true, state.peerName); logActivity(`${state.peerName} entrou na sala`, '＋', `peer-joined-${state.peerName}`); syncStatus(); if (state.mixedStream) await negotiatePublisher(); return; }
  if (message.type === 'offer' && !state.mixedStream && !state.viewingPaused) { closePeer(); const pc = await makePeerConnection(); await pc.setRemoteDescription(message.offer); for (const candidate of state.pendingCandidates) { try { await pc.addIceCandidate(candidate); } catch (error) { logActivity(`Candidato ICE rejeitado: ${error.message}`, '!', 'ice-candidate-failure'); } } state.pendingCandidates = []; const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); sendSignal({ type: 'answer', answer }); return; }
  if (message.type === 'answer' && state.mixedStream && state.peerConnection) { await state.peerConnection.setRemoteDescription(message.answer); return; }
  if (message.type === 'ice-candidate') { if (state.peerConnection?.remoteDescription) { try { await state.peerConnection.addIceCandidate(message.candidate); } catch (error) { logActivity(`Candidato ICE rejeitado: ${error.message}`, '!', 'ice-candidate-failure'); } } else state.pendingCandidates.push(message.candidate); return; }
  if (message.type === 'request-offer' && state.mixedStream) { state.peerPresent = true; await negotiatePublisher(true); return; }
  if (message.type === 'stream-stopped' && !state.mixedStream) { state.remoteStream = null; setStageEmpty('Aguardando transmissão', 'O transmissor ainda não iniciou a captura.'); setRoomPresence('Transmissor conectado', true); syncStatus(); logActivity('O transmissor encerrou a captura', '■', 'remote-stream-stopped'); return; }
  if (message.type === 'viewing-stopped' && state.mixedStream) { closePeer(); return; }
  if (message.type === 'peer-left') { state.peerPresent = false; state.peerName = ''; closePeer(); if (state.remoteStream) { state.remoteStream = null; setStageEmpty('Aguardando transmissão', 'A outra pessoa ainda não iniciou a captura.'); } setRoomPresence('Aguardando alguém entrar'); syncStatus(); logActivity('A outra pessoa saiu da sala', '←', 'peer-left'); }
}
function connectRoom(roomId, role) { state.signalSource?.close(); closePeer(); state.role = role; state.roomId = roomId; state.clientId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`; state.peerPresent = false; state.peerName = ''; const endpoint = new URL('/signal', location.origin); endpoint.searchParams.set('room', roomId); endpoint.searchParams.set('role', role); endpoint.searchParams.set('clientId', state.clientId); endpoint.searchParams.set('name', state.displayName); const source = new EventSource(endpoint); state.signalSource = source; els.roomStatus.textContent = 'Conectando…'; setRoomPresence('Conectando…'); source.onmessage = event => handleSignal(JSON.parse(event.data)); source.onerror = () => { if (state.signalSource === source) { els.roomStatus.textContent = 'Servidor desconectado — tente entrar novamente'; setRoomPresence('Servidor desconectado'); showToast('A conexão com a sala caiu.', 'error'); } }; }
function createRoom() { const roomId = randomRoomCode(); setRoomUrl(roomId); connectRoom(roomId, 'host'); }
function joinRoom() { const roomId = els.roomInput.value.trim().toUpperCase(); if (roomId.length < 4) { showToast('Digite um código de sala válido.', 'error'); return; } setRoomUrl(roomId); connectRoom(roomId, 'guest'); }
function stopViewing() { if (!state.remoteStream || state.mixedStream) return; state.viewingPaused = true; state.remoteStream = null; closePeer(); sendSignal({ type: 'viewing-stopped' }); setStageEmpty('Transmissão pausada', 'Clique em “Voltar a assistir” para retomar.'); els.viewButton.hidden = false; els.viewButton.textContent = '▶  Voltar a assistir'; els.viewButton.setAttribute('aria-label', 'Voltar a assistir'); els.viewButton.title = 'Voltar a assistir'; els.stageEmpty.hidden = false; els.stageShell.classList.remove('has-media'); syncStatus(); logActivity('Você parou de assistir', '■', 'viewing-stopped'); }
function resumeViewing() { if (!state.viewingPaused || !state.peerPresent || state.mixedStream) return; state.viewingPaused = false; els.viewButton.hidden = true; sendSignal({ type: 'request-offer' }); setRoomPresence('Reconectando…', true, state.peerName); showToast('Reconectando à transmissão…'); }
function toggleViewing() { if (state.viewingPaused) resumeViewing(); else stopViewing(); }
function leaveRoom() { state.signalSource?.close(); state.signalSource = null; closePeer(); state.roomId = null; state.role = null; state.clientId = null; state.peerPresent = false; state.peerName = ''; state.viewingPaused = false; els.roomLabel.textContent = 'Sala sem sala'; els.inviteBox.hidden = true; els.roomInput.value = ''; els.roomStatus.textContent = 'Nenhuma sala conectada'; els.youTag.textContent = 'VOCÊ'; setRoomPresence('Crie uma sala para convidar'); clearRoomUrl(); syncStatus(); logActivity('Você saiu da sala', '↪', 'room-left'); }
async function copyInvite() {
  const link = els.inviteLink.value;
  if (!state.roomId || !link) { showToast('Crie ou entre em uma sala antes de copiar o convite.', 'error'); return; }
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link);
    else { els.inviteLink.focus(); els.inviteLink.select(); document.execCommand('copy'); }
    els.copyInvite.textContent = '✓';
    showToast('Link copiado.', 'success');
    logActivity('Link da sala copiado', '↗', `link-copied-${link}`);
    setTimeout(() => { els.copyInvite.textContent = '▣'; }, 1800);
  } catch (error) {
    els.inviteLink.focus(); els.inviteLink.select();
    showToast(`Não foi possível copiar automaticamente: ${error.message || 'selecione e copie o link'}.`, 'error');
  }
}
function inviteFriend() { if (!state.roomId) { createRoom(); showToast('Sala criada. Copie o convite quando ela conectar.'); return; } void copyInvite(); }

async function setMicrophoneEnabled(enabled) { if (enabled) await enableMicrophone(); else disableMicrophone(); els.microphone.checked = Boolean(state.micStream); if (state.displayStream) { if (state.recorder?.state === 'recording') stopRecording(); await prepareMixedStream(); if (state.peerPresent) await negotiatePublisher(); } updateAudioMetrics(); }
async function toggleMic() { await setMicrophoneEnabled(!state.micStream); }
function toggleSystemAudio() { els.systemAudio.checked = true; els.systemAudioButton.classList.add('active'); showToast('O áudio fica sempre ativado quando o navegador oferecer essa opção.'); }
function activateRemoteAudio() { els.stage.muted = false; els.stage.play().then(() => { els.audioActivation.hidden = true; }).catch(() => showToast('Clique novamente para liberar o áudio.', 'error')); }
async function toggleFullscreen() { try { if (document.fullscreenElement) await document.exitFullscreen(); else await els.stageShell.requestFullscreen(); } catch { showToast('O navegador bloqueou o modo tela cheia.', 'error'); } }

els.nameForm.addEventListener('submit', saveDisplayName); els.start.addEventListener('click', startCapture); els.share.addEventListener('click', () => state.displayStream ? stopCapture() : startCapture()); els.end.addEventListener('click', () => stopCapture()); els.record.addEventListener('click', () => state.recorder?.state === 'recording' ? stopRecording() : startRecording()); els.download.addEventListener('click', downloadRecording); els.micButton.addEventListener('click', toggleMic); els.sidebarMicButton.addEventListener('click', toggleMic); els.sidebarAudioButton.addEventListener('click', toggleSystemAudio); els.sidebarSettingsButton.addEventListener('click', openCaptureSettings); els.systemAudioButton.addEventListener('click', toggleSystemAudio); els.viewButton.addEventListener('click', toggleViewing); els.activateAudio.addEventListener('click', activateRemoteAudio); els.fullscreen.addEventListener('click', toggleFullscreen); els.membersToggle.addEventListener('click', toggleMembersPanel); els.membersClose.addEventListener('click', () => setMembersPanelOpen(false)); els.createRoom.addEventListener('click', createRoom); els.railCreateRoom.addEventListener('click', createRoom); els.railBrand.addEventListener('click', focusStage); els.sidebarHelp.addEventListener('click', showHelp); els.stageChannel.addEventListener('click', focusStage); els.recordingsChannel.addEventListener('click', showRecordings); els.inviteFriend.addEventListener('click', inviteFriend); els.headerCopy.addEventListener('click', copyInvite); els.joinRoom.addEventListener('click', joinRoom); els.leaveRoom.addEventListener('click', leaveRoom); els.roomInput.addEventListener('keydown', event => { if (event.key === 'Enter') joinRoom(); });
els.copyInvite.addEventListener('click', copyInvite);
els.clearLog.addEventListener('click', () => { state.activities = []; state.activityKeys.clear(); els.activity.innerHTML = '<div class="activity-empty">Nenhuma atividade ainda.</div>'; }); els.fpsRange.addEventListener('input', event => { state.fps = Number(event.target.value); els.fpsValue.textContent = `${state.fps} FPS`; if (state.displayStream) showToast('A taxa de quadros será aplicada na próxima captura.'); }); $('#qualityOptions').addEventListener('click', event => { const button = event.target.closest('button'); if (!button) return; state.quality = Number(button.dataset.quality); document.querySelectorAll('#qualityOptions button').forEach(item => item.classList.toggle('active', item === button)); if (state.displayStream) showToast('A qualidade será aplicada na próxima captura.'); }); els.microphone.addEventListener('change', event => setMicrophoneEnabled(event.target.checked)); els.systemAudio.addEventListener('change', () => { els.systemAudio.checked = true; els.systemAudioButton.classList.add('active'); }); els.theme.addEventListener('click', () => document.body.classList.toggle('light')); els.stage.addEventListener('click', () => { if (state.remoteStream && els.stage.paused) activateRemoteAudio(); });
const volumeRange = $('#volumeRange'); volumeRange.value = localStorage.getItem(VOLUME_KEY) || '1'; volumeRange.addEventListener('input', event => { els.stage.volume = Number(event.target.value); localStorage.setItem(VOLUME_KEY, event.target.value); revealStageControls(); }); els.stage.addEventListener('volumechange', () => { volumeRange.value = String(els.stage.volume); localStorage.setItem(VOLUME_KEY, els.stage.volume); }); els.stageShell.addEventListener('pointermove', revealStageControls); els.stageShell.addEventListener('pointerdown', revealStageControls); els.stageShell.addEventListener('touchstart', revealStageControls, { passive: true }); document.addEventListener('fullscreenchange', () => { els.fullscreen.textContent = document.fullscreenElement ? '⛶' : '⛶'; }); window.addEventListener('beforeunload', () => { clearControlsTimer(); state.displayStream?.getTracks().forEach(track => track.stop()); state.micStream?.getTracks().forEach(track => track.stop()); state.signalSource?.close(); });

function initializeRoomFromUrl() { const roomFromUrl = new URLSearchParams(location.hash.replace(/^#/, '')).get('room'); if (roomFromUrl) { const roomId = roomFromUrl.toUpperCase(); els.roomInput.value = roomId; els.emptyTitle.textContent = 'Aguardando transmissão'; els.emptySubtitle.textContent = 'A outra pessoa ainda não iniciou a captura.'; connectRoom(roomId, 'guest'); } }
const savedDisplayName = localStorage.getItem(DISPLAY_NAME_KEY); if (savedDisplayName) { applyDisplayName(savedDisplayName); unlockApp(); initializeRoomFromUrl(); } else { els.displayNameInput.focus(); }
