const $ = id => document.getElementById(id);
const api = window.tsg;
function updateWindowState(state) {
  if (!state) return;
  const button = $('window-maximize');
  const label = state.expanded ? 'Restaurar' : 'Maximizar';
  button.textContent = state.expanded ? '❐' : '□';
  button.title = label;
  button.setAttribute('aria-label', label);
}
for (const action of ['minimize', 'maximize', 'close']) {
  $(`window-${action}`).onclick = () => {
    api.windowAction(action).then(updateWindowState).catch(error => status(error.message, true));
  };
}
api.onWindowState(updateWindowState);
let role = null;
let currentPage = 'home', avatarCopies = 0;
let peer = null;
let stream = null;
let configuration = null;
let startupInfo = null;
function updateStartupNotice() {
  const notice = $('startup-notice');
  const problem = startupInfo && !startupInfo.skipped && !startupInfo.disabled && !startupInfo.configured;
  notice.hidden = !problem;
  notice.textContent = !problem ? '' : startupInfo.state === 'blocked' ? 'El inicio automático figura deshabilitado en Windows. Revisa Aplicaciones de inicio.' : 'No se pudo confirmar el inicio automático. La recepción sigue disponible. Revisa Aplicaciones de inicio de Windows.';
}

let candidates = [];
let busy = false;
let generation = 0;
let videoTimer = null;
let disconnectTimer = null;
let signalQueue = Promise.resolve();
let receiverRetryTimer = null;
let transport = 'webrtc';
let liveSender = null;
let liveReceiver = null;
let statsTimer = null;
let iceTimer = null;
// Calidad de imagen para cada perfil. Pantallas con texto (Excel, documentos) necesitan nitidez:
// solo el perfil Fluidez prioriza movimiento sobre resolución.
function videoTuning() {
  const quality = configuration?.quality || 'balanced';
  if (quality === 'sharp') return { hint: 'detail', degradation: 'maintain-resolution', max: 8000, start: 5000, min: 1000 };
  if (quality === 'smooth') return { hint: 'motion', degradation: 'maintain-framerate', max: 3000, start: 2000, min: 600 };
  return { hint: 'detail', degradation: 'balanced', max: 6000, start: 4000, min: 1000 };
}
// WebRTC empieza con ~300 kbps y sube en varios segundos, por eso la imagen inicial se ve borrosa.
// En la red local se indica un bitrate inicial alto para que se vea nítido desde el primer segundo.
function tuneAnswer(sdp) {
  const { max, start, min } = videoTuning();
  const params = `x-google-start-bitrate=${start};x-google-min-bitrate=${min};x-google-max-bitrate=${max}`;
  const lines = sdp.split('\r\n'); const video = new Set(); const withFmtp = new Set();
  for (const line of lines) { const match = /^a=rtpmap:(\d+) (H264|VP8|VP9|AV1)\//i.exec(line); if (match) video.add(match[1]); }
  for (const line of lines) { const match = /^a=fmtp:(\d+) /.exec(line); if (match && video.has(match[1])) withFmtp.add(match[1]); }
  const result = [];
  for (const line of lines) {
    const fmtp = /^a=fmtp:(\d+) /.exec(line);
    result.push(fmtp && video.has(fmtp[1]) && !line.includes('x-google-') ? `${line};${params}` : line);
    const rtpmap = /^a=rtpmap:(\d+) /.exec(line);
    if (rtpmap && video.has(rtpmap[1]) && !withFmtp.has(rtpmap[1])) result.push(`a=fmtp:${rtpmap[1]} ${params}`);
  }
  return result.join('\r\n');
}
let frameCallback = null;
let audioSender = null;
let audioReceiver = null;
let audioProblem = false;

function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}
function show(id) {
  document.body.classList.toggle('waiting', id === 'receiver');
  document.body.classList.toggle('presenting', id === 'view');
  document.body.classList.toggle('on-home', id === 'home');
  if (id !== 'picker' && $('help-dialog').open) $('help-dialog').close();
  if (currentPage === 'internet' && id !== 'internet') stopInternet();
  for (const section of ['home', 'receiver', 'view', 'settings', 'picker', 'vpn', 'lab', 'internet']) $(section).hidden = section !== id;
  currentPage = id; closeNav();
}
function setBusy(value) {
  busy = value;
  $('choose-send').disabled = value;
  $('change-source').disabled = value;
  $('start-selected').disabled = value || !selectedContent;
  $('cancel-picker').disabled = value;
  $('refresh-sources').disabled = value;
  for (const button of document.querySelectorAll('[data-kind]')) button.disabled = value;
}
function closePeer() {
  clearInterval(statsTimer);
  clearTimeout(iceTimer);
  if (peer) { peer.onconnectionstatechange = null; peer.onicecandidate = null; peer.ontrack = null; peer.close(); }
  peer = null;
}
function closeMedia() {
  audioSender?.close(); audioReceiver?.close(); audioSender = audioReceiver = null; audioProblem = false;
  $('toggle-audio').hidden = true;
  clearTimeout(videoTimer);
  clearTimeout(disconnectTimer);
  liveSender?.close();
  liveReceiver?.close();
  liveSender = null;
  liveReceiver = null;
  if (frameCallback !== null) $('video').cancelVideoFrameCallback(frameCallback);
  frameCallback = null;
  closePeer();
  if (stream) stream.getTracks().forEach(track => track.stop());
  stream = null;
  $('video').srcObject = null;
  $('video').hidden = false;
  $('compatible-video').hidden = true;
  $('compatible-video').getContext('2d').clearRect(0, 0, $('compatible-video').width, $('compatible-video').height);
  delete $('compatible-video').dataset.frames;
  delete $('compatible-video').dataset.codec;
  $('transmission-stats').textContent = '';
  delete $('transmission-stats').dataset.metrics;
  transport = 'webrtc';
  candidates = [];
}
async function reset(message = 'Sesión finalizada.') {
  generation++;
  changingSource = false;
  sharedContent = null;
  closeMedia();
  if (configuration?.isReceiver) await api.disconnectPeer();
  else await api.stop();
  if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  role = configuration?.isReceiver ? 'receiver' : null;
  document.body.classList.remove('receiving');
  setBusy(false);
  show(configuration?.isReceiver ? 'receiver' : 'home');
  status(message);
}
async function fail(error) {
  await reset();
  status(error.message || 'Ocurrió un error. Vuelve a intentarlo.', true);
}
function view() {
  if (role === 'receiver') void api.presentationStarted().catch(error => { void fail(error); });
  show('view');
  $('view-role').textContent = role === 'sender' ? 'TRANSMITIENDO DESDE ESTE EQUIPO' : 'RECEPTOR · SOLO VISUALIZACIÓN';
  $('view-title').textContent = role === 'sender' ? `Compartiendo: ${sharedContent?.name || selectedContent?.name || 'selección'}` : 'Pantalla del notebook';
  $('view-note').textContent = role === 'sender' ? 'Solo se comparte el contenido elegido. Si compartes una pantalla completa, también se verán sus notificaciones. Pulsa Detener para finalizar.' : 'Receptor automático. La transmisión se controla desde el notebook.';
  $('video-wait').hidden = false;
  $('video-wait-label').textContent = 'Conectando';
  $('fullscreen').hidden = role !== 'receiver';
  $('change-source').hidden = role !== 'sender';
  document.body.classList.toggle('receiving', role === 'receiver');
}
function watchDecodedFrames(epoch) {
  const next = () => {
    if (epoch !== generation || role !== 'receiver' || transport !== 'webrtc') return;
    $('video-wait').hidden = true;
    clearTimeout(videoTimer);
    videoTimer = setTimeout(() => { void requestCompatible(); }, 8000);
    frameCallback = $('video').requestVideoFrameCallback(next);
  };
  frameCallback = $('video').requestVideoFrameCallback(next);
}
async function requestCompatible() {
  if (role !== 'receiver' || transport === 'fallback') return;
  const epoch = generation;
  transport = 'fallback';
  clearTimeout(videoTimer);
  clearTimeout(disconnectTimer);
  closePeer();
  $('video').srcObject = null;
  $('video').hidden = true;
  $('compatible-video').hidden = false;
  $('video-wait-label').textContent = 'Conectando';
  $('video-wait').hidden = false;
  liveReceiver = new TSGLiveVideo.Receiver({
    canvas: $('compatible-video'), api,
    onError: error => { if (epoch === generation) void fail(error); },
    onFrame: () => {
      if (epoch !== generation) return;
      $('video-wait').hidden = true;
      clearTimeout(videoTimer);
      videoTimer = setTimeout(() => { void fail(new Error('Se interrumpió la recepción de video. Vuelve a transmitir desde el notebook.')); }, 12000);
    }
  });
  try {
    await api.signal({ type: 'fallback-request' });
    if (epoch !== generation || transport !== 'fallback') return;
    videoTimer = setTimeout(() => { void fail(new Error('No llegan imágenes desde el notebook. Detén la transmisión y vuelve a intentarlo.')); }, 12000);
  } catch (error) { await fail(error); }
}
async function startCompatible() {
  if (role !== 'sender' || transport === 'fallback') return;
  if (!stream?.active) throw new Error('La captura de pantalla no está disponible.');
  const epoch = generation;
  transport = 'fallback';
  clearTimeout(videoTimer);
  clearTimeout(disconnectTimer);
  closePeer();
  await api.signal({ type: 'fallback-start' });
  if (epoch !== generation || role !== 'sender' || !stream?.active) return;
  liveSender = new TSGLiveVideo.Sender({
    video: $('video'), api, quality: configuration?.quality || 'balanced',
    onError: error => { if (epoch === generation) void fail(error); },
    onMetrics: metrics => { if (epoch === generation) reportVideoMetrics(metrics); }
  });
  await liveSender.start();
  status('Transmitiendo · Video comprimido de baja demora por conexión local cifrada.');
  $('video-wait').hidden = true;
}
function receiveFrame(data) {
  if (role !== 'receiver' || transport !== 'fallback') return;
  liveReceiver?.receive(data);
}
function audioError(error) {
  if (audioProblem) return;
  audioProblem = true;
  if(audioSender){audioSender.track.onended=null;audioSender.track.stop();stream?.removeTrack(audioSender.track);}
  audioSender?.close(); audioReceiver?.close(); audioSender = audioReceiver = null;
  $('toggle-audio').hidden = role !== 'sender';
  $('toggle-audio').textContent = 'Audio no disponible';
  $('toggle-audio').disabled = true;
  $('toggle-audio').title = error.message;
  if (role === 'sender') void api.signal({type:'audio-state',enabled:false}).catch(()=>{});
  status('La imagen continúa, pero el audio no está disponible: ' + error.message, true);
}
async function startAudio(epoch) {
  const track = stream?.getAudioTracks()[0];
  if (!track) { if ($('share-audio').checked) audioError(new Error('Windows no entregó una pista de sonido del equipo.')); return; }
  const sender = new LumaAudio.Sender({track,api,onError:error=>{if(epoch===generation)audioError(error);}});
  audioSender = sender;
  track.onended = ()=>{if(epoch===generation&&audioSender===sender)audioError(new Error('Se detuvo la captura del sonido del equipo.'));};
  try {
    await sender.start();
    if(epoch!==generation||sender.closed)return;
    await api.signal({type:'audio-state',enabled:true});
    $('toggle-audio').hidden = false; $('toggle-audio').disabled = false; $('toggle-audio').title = ''; $('toggle-audio').textContent = 'Silenciar audio';
    $('toggle-audio').setAttribute('aria-pressed','false');
  } catch(error) {if(epoch===generation)audioError(error);}
}
$('toggle-audio').onclick = async()=>{
  const sender = audioSender; if(!sender||sender.closed)return;
  sender.muted = !sender.muted;
  sender.track.enabled = !sender.muted;
  $('toggle-audio').textContent = sender.muted?'Activar audio':'Silenciar audio';
  $('toggle-audio').setAttribute('aria-pressed',String(sender.muted));
  try{await api.signal({type:'audio-state',enabled:!sender.muted});}catch(error){audioError(error);}
};
function audioState(enabled) {
  if(role!=='receiver')return;
  audioReceiver?.close(); audioReceiver=null;
  if(enabled){const epoch=generation;audioReceiver=new LumaAudio.Receiver({onError:error=>{if(epoch===generation)audioError(error);}});}
}
function reportVideoMetrics(metrics) {
  const label = metrics.codec?.startsWith('avc1') ? 'H.264' : metrics.codec === 'vp8' ? 'VP8' : metrics.codec === 'jpeg' ? 'JPEG adaptativo' : 'WebRTC';
  $('transmission-stats').textContent = `${label} · ${Math.round(metrics.fps || 0)} fps · respuesta ${Math.round(metrics.responseMs || 0)} ms · ${metrics.width || 0}×${metrics.height || 0}`;
  $('transmission-stats').dataset.metrics = JSON.stringify(metrics);
}
function createPeer() {
  const connection = new RTCPeerConnection({ iceServers: [] });
  peer = connection;
  const epoch = generation;
  connection.onicecandidate = event => {
    if (event.candidate && peer === connection) api.signal({ type: 'ice', candidate: event.candidate.toJSON() }).catch(error => { if (generation === epoch) void fail(error); });
  };
  connection.ondatachannel = event => event.channel.close();
  connection.ontrack = event => {
    if (peer !== connection || transport !== 'webrtc' || role !== 'receiver' || event.track.kind !== 'video') return;
    $('video').srcObject = new MediaStream([event.track]);
    try { if ('jitterBufferTarget' in event.receiver) event.receiver.jitterBufferTarget = 0; } catch {}
    try { if ('playoutDelayHint' in event.receiver) event.receiver.playoutDelayHint = 0; } catch {}
    watchDecodedFrames(epoch);
    $('video').play().catch(() => { void requestCompatible(); });
  };
  if (role === 'sender') statsTimer = setInterval(async () => {
    try {
      const stats = await connection.getStats();
      if (peer !== connection || transport !== 'webrtc') return;
      let outbound; let pair;
      stats.forEach(item => {
        if (item.type === 'outbound-rtp' && item.kind === 'video') outbound = item;
        if (item.type === 'candidate-pair' && item.state === 'succeeded' && item.nominated) pair = item;
      });
      if (outbound) reportVideoMetrics({ codec: 'WebRTC', fps: outbound.framesPerSecond || 0, responseMs: (pair?.currentRoundTripTime || 0) * 1000, width: outbound.frameWidth, height: outbound.frameHeight });
    } catch { /* Puede cerrarse mientras se obtiene la muestra. */ }
  }, 1000);
  connection.onconnectionstatechange = () => {
    if (peer !== connection || transport !== 'webrtc') return;
    clearTimeout(disconnectTimer);
    if (connection.connectionState === 'connected') {
      status(role === 'sender' ? 'Transmitiendo · Video directo al PC receptor.' : 'Conectado · Recibiendo pantalla.');
    } else if (connection.connectionState === 'failed') {
      void (role === 'receiver' ? requestCompatible() : startCompatible()).catch(fail);
    }
    else if (connection.connectionState === 'disconnected') {
      status('Conexión interrumpida. Intentando recuperar el video…');
      disconnectTimer = setTimeout(() => { if (generation === epoch) void (role === 'receiver' ? requestCompatible() : startCompatible()).catch(fail); }, 3000);
    }
  };
  if (role === 'receiver') {
    // En la LAN, ICE con candidatos locales conecta en menos de un segundo. Si no lo logra
    // (UDP bloqueado), se pasa de inmediato al video compatible por TCP en lugar de esperar.
    iceTimer = setTimeout(() => {
      if (generation === epoch && peer === connection && transport === 'webrtc' && !['connected','completed'].includes(connection.iceConnectionState)) void requestCompatible();
    }, 2500);
    videoTimer = setTimeout(() => { if (generation === epoch) void requestCompatible(); }, 6000);
  }
  return connection;
}
async function flushCandidates() {
  for (const candidate of candidates) await peer.addIceCandidate(candidate);
  candidates = [];
}
async function handleEvent(message) {
  if (!role) return;
  if (message.type === 'disconnected') {
    if (role === 'receiver') {
      generation++;
      closeMedia();
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      document.body.classList.remove('receiving');
      show('receiver'); status('El notebook se desconectó. Esperando una nueva transmisión.');
    } else await reset('El receptor se desconectó. La pantalla dejó de compartirse.');
  } else if (message.type === 'error') throw new Error(message.message);
  else if (message.type === 'audio-state') audioState(message.enabled);
  else if (message.type === 'frame-ack') liveSender?.ack(message.id);
  else if (message.type === 'video-keyframe') liveSender?.requestKey();
  else if (message.type === 'codec-reject') liveSender?.reject(message.codec);
  else if (message.type === 'fallback-request' && role === 'sender') await startCompatible();
  else if (message.type === 'fallback-start' && role === 'receiver') await requestCompatible();
  else if (message.type === 'peer-ready') status('Notebook conectado. Esperando el video…');
  else if (message.type === 'offer' && role === 'receiver') {
    const earlyCandidates = candidates;
    closeMedia();
    candidates = earlyCandidates;
    view();
    const connection = createPeer();
    await connection.setRemoteDescription(message.description);
    // Solo se acepta una pista de video entrante, nunca audio ni envío de medios.
    for (const transceiver of connection.getTransceivers()) transceiver.direction = transceiver.receiver.track.kind === 'video' ? 'recvonly' : 'inactive';
    await flushCandidates();
    await connection.setLocalDescription(await connection.createAnswer());
    await api.signal({ type: 'answer', description: connection.localDescription.toJSON() });
  } else if (message.type === 'answer' && role === 'sender' && peer && transport === 'webrtc') {
    let description = message.description;
    try { description = { type: 'answer', sdp: tuneAnswer(description.sdp) }; } catch { description = message.description; }
    await peer.setRemoteDescription(description).catch(() => peer.setRemoteDescription(message.description));
    await flushCandidates();
  } else if (message.type === 'ice' && transport === 'webrtc') {
    if (peer?.remoteDescription) await peer.addIceCandidate(message.candidate);
    else candidates.push(message.candidate);
  }
}
// ---- Actualización desde GitHub: siempre con confirmación en un modal ----
let updateState = 'idle';
let latestUpdate = null;
// Punto rojo y textos de la opción de actualización según lo publicado en GitHub.
function setUpdateBadge(latest) {
  latestUpdate = latest || null;
  const installed = configuration?.version ? `Versión ${configuration.version} instalada` : 'Desde GitHub';
  // El aviso va en el menú ☰, donde están las actualizaciones.
  $('nav-toggle').classList.toggle('has-update', !!latest);
  $('nav-toggle').title = latest ? `Menú · actualización disponible: LumaCast ${latest}` : 'Menú';
  $('menu-update').classList.toggle('has-update', !!latest);
  $('menu-update-label').textContent = latest ? 'Actualización disponible' : 'Buscar actualización';
  $('menu-update-hint').textContent = latest ? `Versión ${latest} lista para instalar` : installed;
  $('menu-update').setAttribute('aria-label', latest ? `Actualización disponible: versión ${latest}` : 'Buscar actualización');
  // Acceso directo del menú principal.
}
// Notas de la actualización (texto del README): «### Sección», «- **Título:** detalle» y
// sub-puntos con sangría. Se arman con elementos (nunca HTML del texto) para verlas ordenadas.
function renderUpdateNotes(notes = '') {
  const box = $('update-notes'); box.replaceChildren();
  let list = null, item = null, sub = null;
  const add = (tag, className, text) => { const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = text; return element; };
  const point = (text, target) => {
    const li = add('li');
    const clean = text.replace(/\*\*/g, '').replace(/`/g, '');
    const match = /^([^:]{2,60}):\s+(.+)$/.exec(clean);
    if (match) li.append(add('strong', '', match[1]), add('span', '', match[2]));
    else li.append(add('span', '', clean));
    target.append(li); return li;
  };
  for (const raw of String(notes).split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) continue;
    const heading = /^#{2,4}\s+(.+)/.exec(line);
    if (heading) { box.append(add('h3', 'update-notes-title', heading[1].replace(/\*\*/g, ''))); list = null; sub = null; continue; }
    const bullet = /^(\s*)(?:[-*]|\d+\.)\s+(.+)/.exec(line);
    if (bullet && bullet[1].length >= 2 && item) { if (!sub) { sub = add('ul', 'update-notes-sub'); item.append(sub); } point(bullet[2], sub); continue; }
    if (!list) { list = add('ul', 'update-notes-list'); box.append(list); }
    item = point(bullet ? bullet[2] : line.trim(), list); sub = null;
  }
}
function updateView({ title, message, notes = '', confirm = false, progress = null, detail = '', closable = true }) {
  $('update-title').textContent = title;
  $('update-message').textContent = message;
  renderUpdateNotes(notes); $('update-notes').hidden = !notes;
  $('update-confirm').hidden = !confirm;
  $('update-progress').hidden = progress === null;
  if (progress !== null) $('update-progress-bar').style.width = Math.max(0, Math.min(100, progress)) + '%';
  $('update-detail').textContent = detail; $('update-detail').hidden = !detail;
  $('update-cancel').hidden = !closable;
  $('update-cancel').textContent = confirm ? 'Ahora no' : 'Cerrar';
}
const megabytes = bytes => (bytes / 1048576).toLocaleString('es-CL', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
async function openUpdates() {
  if (updateState === 'installing') return;
  updateState = 'checking';
  updateView({ title: 'Buscando actualizaciones…', message: 'Consultando la última versión publicada en GitHub.', closable: true });
  if (!$('update-dialog').open) $('update-dialog').showModal();
  try {
    const result = await api.updateCheck();
    if (updateState !== 'checking') return;
    if (!result.available) {
      updateState = 'idle';
      setUpdateBadge(null);
      updateView({ title: 'LumaCast está actualizado', message: `Tienes la versión ${result.current}, que es la más reciente publicada.` });
      return;
    }
    updateState = 'confirm';
    updateView({
      title: `¿Actualizar a LumaCast ${result.latest}?`,
      message: `Tienes la versión ${result.current}. Al confirmar, la nueva versión (${megabytes(result.size)} MB) se descargará e instalará sola. LumaCast se cerrará y volverá a abrirse automáticamente; tus ajustes se conservan.`,
      notes: result.notes, confirm: true
    });
  } catch (error) {
    if (updateState !== 'checking') return;
    updateState = 'idle';
    updateView({ title: 'No se pudo buscar actualizaciones', message: error.message || 'Vuelve a intentarlo más tarde.' });
  }
}
async function installUpdate() {
  if (updateState !== 'confirm') return;
  if (stream || peer || liveReceiver || busy) { updateView({ title: 'Transmisión en curso', message: 'Detén la transmisión antes de actualizar. Después vuelve a pulsar Actualizar.' }); updateState = 'idle'; return; }
  updateState = 'installing';
  updateView({ title: 'Descargando actualización…', message: 'No cierres LumaCast. La instalación comenzará sola al terminar la descarga.', progress: 0, detail: 'Preparando la descarga…', closable: false });
  try {
    const result = await api.updateInstall();
    updateView({ title: `Instalando LumaCast ${result.version}…`, message: 'LumaCast se cerrará y volverá a abrirse en unos segundos con la nueva versión. No necesitas hacer nada más.', progress: 100, closable: false });
  } catch (error) {
    updateState = 'idle';
    updateView({ title: 'No se pudo actualizar', message: (error.message || 'Ocurrió un error.').replace(/^Error invoking remote method '[^']+': (Error: )?/, '') + ' LumaCast sigue funcionando con la versión actual.' });
  }
}
$('update-confirm').onclick = () => { void installUpdate(); };
$('update-cancel').onclick = () => { if (updateState !== 'installing') { updateState = 'idle'; $('update-dialog').close(); } };
$('update-dialog').addEventListener('cancel', event => { if (updateState === 'installing') event.preventDefault(); else updateState = 'idle'; });
api.onEvent(message => {
  if (message.type === 'update-progress') {
    if (updateState === 'installing') updateView({ title: 'Descargando actualización…', message: 'No cierres LumaCast. La instalación comenzará sola al terminar la descarga.', progress: message.received / message.total * 100, detail: `${megabytes(message.received)} de ${megabytes(message.total)} MB`, closable: false });
    return;
  }
  if (message.type === 'update-available') {
    setUpdateBadge(message.latest);
    return;
  }
  if (message.type === 'update-none') {
    if (updateState !== 'installing') setUpdateBadge(null);
    return;
  }
  if (message.type === 'widget-command') widgetCommand(message.command, message);
  if (message.type === 'vpn-state') vpnUpdate(message.state);
  if (message.type === 'internet-progress') renderSpeedProgress(message.progress);
  if (message.type === 'internet-stability') renderStability(message.series);
  if (message.type === 'internet-network') renderInternetConnection(message.network);
  if (message.type === 'vpn-progress') { vpnLoad.remote = message.value; vpnLoad.remoteAt = Date.now(); }
  if (message.type === 'vpn-state-error') { status('VPN: ' + message.message); renderVpn(null, message.message, true); }
});
// Herramientas de la barra flotante (burbujas).
function widgetCommand(command, message = {}) {
  closeMenu();
  if (command === 'transmit') { if (!stream?.active && !$('choose-send').disabled) $('choose-send').click(); }
  else if (command === 'stop') { if (stream?.active || role === 'sender') $('stop').click(); }
  else if (command === 'switch') { if (stream?.active) $('change-source').click(); }
  else if (command === 'vpn') void openVpn();
  // Burbuja «Inicio» (clic izquierdo en el avatar): pantalla de inicio, sin cortar una transmisión.
  else if (command === 'home') { if (!busy && !stream?.active && configuration && !configuration.isReceiver && currentPage !== 'view') void initialize(); }
  // Burbuja «Clima» (clic derecho en el avatar): ajustes del clima.
  else if (command === 'weather') void openWeather();
  // Burbuja «Internet» (clic izquierdo en el avatar): test de velocidad y estabilidad.
  else if (command === 'internet') openInternet();
  // Burbuja VPN: sin usuario guardado se abre el panel y se piden los datos; con error de usuario, igual.
  else if (command === 'vpn-connect') void openVpn().then(() => { if (!vpnAction && !vpnInfo?.connection?.connected && !vpnInfo?.busy) void vpnConnect('auto'); });
  else if (command === 'vpn-login') void openVpn().then(() => { vpnPendingMethod = 'auto'; openVpnLogin(message.message || ''); });
  else if (command === 'updates') void openUpdates();
  else if (command === 'theme') renderTheme(LumaTheme.get());
}
api.onEvent(message => {
  if (message.type === 'update-progress' || message.type === 'update-available' || message.type === 'update-none' || message.type === 'widget-command' || message.type.startsWith('internet-') || message.type === 'vpn-state' || message.type === 'vpn-state-error' || message.type === 'vpn-progress') return;
  if(message.type==='source-warning'){status(message.message,true);return;}
  if (message.type === 'audio') { if(role==='receiver' && $('video-wait').hidden)audioReceiver?.receive(message.data); return; }
  if (message.type === 'frame') { void receiveFrame(message.data); return; }
  signalQueue = signalQueue.then(() => handleEvent(message)).catch(fail);
});
async function startReceiver() {
  if (busy) return;
  setBusy(true);
  clearTimeout(receiverRetryTimer);
  try {
    const info = await api.host();
    role = 'receiver';
    show('receiver'); status('Esperando al notebook. El receptor está disponible.');
    startupInfo = info.startup;
    updateStartupNotice();
  } catch (error) {
    show('receiver');
    status('Preparando el receptor. Se reintentará automáticamente…', true);
    receiverRetryTimer = setTimeout(startReceiver, 3000);
  }
  finally { setBusy(false); }
}
async function transmitSelected() {
  if (busy) return;
  if (!configuration || configuration.isReceiver) return;
  setBusy(true);
  const epoch = generation;
  try {
    if (!selectedContent) throw new Error('Selecciona qué compartir.');
    const source = selectedContent;
    status('Conectando con el receptor configurado…');
    await api.connect();
    if (epoch !== generation) return;
    role = 'sender';
    if (!source) throw new Error('No se encontró una pantalla para transmitir.');
    const shareAudio = $('share-audio').checked;
    await api.selectSource(source.id, shareAudio);
    if(epoch!==generation)return;
    const captureWidth = configuration.quality === 'smooth' ? 1280 : 1920;
    const captureHeight = configuration.quality === 'smooth' ? 720 : 1080;
    const captureOptions = { audio: shareAudio ? {echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:2,sampleRate:48000} : false, video: { width: { ideal: captureWidth, max: captureWidth }, height: { ideal: captureHeight, max: captureHeight }, frameRate: { ideal: 30, max: 30 } } };
    let capture;
    try { capture = await navigator.mediaDevices.getDisplayMedia(captureOptions); }
    catch(error) {
      if (!shareAudio || !['NotReadableError','NotSupportedError'].includes(error.name) || epoch !== generation) throw error;
      await api.selectSource(source.id,false);
      capture = await navigator.mediaDevices.getDisplayMedia({...captureOptions,audio:false});
    }
    if (epoch !== generation) { stopCapture(capture); return; }
    stream = capture;
    const track = stream.getVideoTracks()[0];
    const tuning = videoTuning();
    track.contentHint = tuning.hint;
    bindCaptureEnd(track);
    await api.transmissionStarted();
    if (epoch !== generation) return;
    sharedContent = source;
    view();
    $('video').srcObject = stream;
    await $('video').play();
    const connection = createPeer();
    const transceiver = connection.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
    const codecs = RTCRtpSender.getCapabilities?.('video')?.codecs;
    if (codecs && transceiver.setCodecPreferences) {
      const preferred = codecs.filter(codec => codec.mimeType.toLowerCase() === 'video/h264' && /profile-level-id=42/i.test(codec.sdpFmtpLine || ''));
      if (preferred.length) transceiver.setCodecPreferences([...preferred, ...codecs.filter(codec => !preferred.includes(codec))]);
    }
    const parameters = transceiver.sender.getParameters();
    if (parameters.encodings?.length) {
      parameters.encodings[0].maxBitrate = tuning.max * 1000;
      parameters.encodings[0].maxFramerate = 30;
      parameters.encodings[0].networkPriority = 'high';
      parameters.encodings[0].priority = 'high';
      parameters.degradationPreference = tuning.degradation;
      await transceiver.sender.setParameters(parameters).catch(async () => {
        delete parameters.encodings[0].networkPriority; delete parameters.encodings[0].priority;
        await transceiver.sender.setParameters(parameters);
      });
    }
    await connection.setLocalDescription(await connection.createOffer());
    await api.signal({ type: 'offer', description: connection.localDescription.toJSON() });
    status('Estableciendo transmisión de video…');
    await startAudio(epoch);
    // Deja lista la lista de fuentes para que «Cambiar pestaña» abra sin esperar.
    setTimeout(() => { if (epoch === generation && role === 'sender') void api.sources().then(sources => { if (epoch === generation && $('picker').hidden) availableSources = sources; }).catch(() => {}); }, 1500);
  } catch (error) { if (epoch === generation) await fail(error); }
  finally { if (epoch === generation) setBusy(false); }
}
function bindCaptureEnd(track) {
  track.onended = () => { if (stream?.getVideoTracks().includes(track)) void reset('La fuente compartida se cerró.'); };
}
function stopCapture(media) {
  media?.getTracks().forEach(track => { track.onended = null; track.stop(); });
}
async function replaceSource() {
  if (busy || !changingSource || role !== 'sender' || !stream?.active) return;
  const source = selectedContent;
  const previousStream = stream; const previousContent = sharedContent; const epoch = generation;
  let candidate = null; let committed = false; let replacedSender = null;
  const preview = document.createElement('video'); preview.muted = true; preview.playsInline = true;
  setBusy(true);
  try {
    await api.selectSource(source.id);
    if(epoch!==generation)return;
    const width = configuration.quality === 'smooth' ? 1280 : 1920;
    const height = configuration.quality === 'smooth' ? 720 : 1080;
    candidate = await navigator.mediaDevices.getDisplayMedia({audio:false,video:{width:{ideal:width,max:width},height:{ideal:height,max:height},frameRate:{ideal:30,max:30}}});
    preview.srcObject = candidate;
    let timer;
    try { await Promise.race([preview.play(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('La nueva fuente no entrega imagen.')),5000);})]); }
    finally { clearTimeout(timer); }
    if (epoch !== generation || role !== 'sender' || !previousStream.active) return;
    const track = candidate.getVideoTracks()[0];
    if (!track || track.readyState !== 'live') throw new Error('La fuente seleccionada se cerró.');
    track.contentHint = videoTuning().hint;
    if (transport === 'webrtc') {
      const sender = peer?.getSenders().find(item=>item.track?.kind === 'video');
      if (!sender) throw new Error('La conexión de video no está disponible.');
      await sender.replaceTrack(track); replacedSender = sender;
    }
    if (epoch !== generation) return;
    stream = candidate; $('video').srcObject = candidate;
    await $('video').play();
    if (epoch !== generation) return;
    sharedContent = source; bindCaptureEnd(track);
    committed = true; changingSource = false;
    // El sonido del equipo es independiente de la ventana elegida.
    // Conserva la misma pista para que cambiar imagen no corte el audio.
    for(const audio of previousStream.getAudioTracks()){previousStream.removeTrack(audio);candidate.addTrack(audio);}
    stopCapture(previousStream);
    // El canal WebRTC y el emisor compatible siguen vivos. Este último observa
    // el mismo elemento de video y reajusta dimensiones con un fotograma clave.
    show('view');
    $('view-title').textContent = 'Compartiendo: ' + source.name;
    $('video-wait').hidden = true;
    status('Contenido cambiado. La transmisión continúa.');
  } catch (error) {
    if (epoch === generation && previousStream.active) {
      try {
        if (replacedSender && transport === 'webrtc') await replacedSender.replaceTrack(previousStream.getVideoTracks()[0]);
        stream = previousStream; sharedContent = previousContent;
        $('video').srcObject = previousStream; await $('video').play();
        status(error.message + ' Se mantiene el contenido anterior.', true);
      } catch (restoreError) { await fail(restoreError); }
    }
  } finally {
    preview.pause(); preview.srcObject = null;
    if (!committed) stopCapture(candidate);
    if (epoch !== generation) stopCapture(previousStream);
    if (epoch === generation) setBusy(false);
  }
}
$('video').onplaying = () => { if (role === 'sender') $('video-wait').hidden = true; };
$('stop').onclick = () => { void reset(configuration?.isReceiver ? 'Transmisión detenida. Esperando otro notebook.' : 'Dejaste de compartir la pantalla.'); };
async function fullscreen() {
  if (role !== 'receiver') return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.querySelector('.stage').requestFullscreen();
  } catch (error) { status(error.message, true); }
}
$('fullscreen').onclick = fullscreen;
$('video').ondblclick = fullscreen;
window.addEventListener('beforeunload', () => { clearTimeout(receiverRetryTimer); closeMedia(); });
async function initialize() {
  try {
    configuration = await api.configuration();
    setUpdateBadge(latestUpdate); renderTheme(LumaTheme.get());
    // La versión no se muestra en el título ni en el pie (está en «Buscar actualización»).
    document.querySelector('.window-title').title = `LumaCast ${configuration.version}`;
    if (configuration.needsSetup) { openSettings(); return; }
    if (configuration.isReceiver) {
      show('receiver');
      await startReceiver();
    } else {
      show('home');
      setBusy(false);
      status('Listo. Pulsa Transmitir pantalla y elige qué compartir.');
    }
  } catch (error) { status(error.message, true); }
}
let selectedContent = null;
let sharedContent = null;
let changingSource = false;
let sourceKind = 'screen';
let availableSources = [];
let sourceLoadId = 0;
// Campos de conexión: un solo formulario que se muestra en Configuración o dentro del modal
// que abre la tuerca del selector de transmisión.
const connectionDialog = $('connection-dialog');
function fillConnectionForm() {
  document.querySelector('input[name="role"][value="' + (configuration.role || configuration.suggestedRole || 'sender') + '"]').checked = true;
  $('receiver-ip').value = configuration.receiverHost;
  $('quality').value = configuration.quality || 'balanced';
  $('auto-start').checked = configuration.autoStartReceiver !== false;
}
function formInDialog() { return connectionDialog.contains($('settings-form')); }
function openConnectionDialog() {
  if (!configuration || busy || changingSource || connectionDialog.open) return;
  fillConnectionForm();
  $('connection-dialog-body').append($('settings-form'));
  $('save-settings').textContent = 'Guardar'; $('settings-cancel').textContent = 'Cancelar'; $('settings-cancel').hidden = false;
  connectionDialog.showModal();
  $('receiver-ip').focus();
}
function closeConnectionDialog() { if (connectionDialog.open) connectionDialog.close(); }
function openSettings() {
  if (!configuration) return;
  if (stream || peer || liveReceiver || busy) { status('Detén la transmisión antes de cambiar la configuración.', true); return; }
  clearTimeout(receiverRetryTimer);
  closeConnectionDialog();
  $('settings-home').append($('settings-form'));
  $('save-settings').textContent = 'Guardar y continuar'; $('settings-cancel').textContent = 'Volver';
  fillConnectionForm();
  // Solo la primera configuración lleva título; después basta la sección «Transmitir pantalla · Configuración».
  $('settings-title').textContent = 'Configura este equipo una sola vez.';
  $('settings-title').hidden = !configuration.needsSetup;
  $('settings-cancel').hidden = !!configuration.needsSetup;
  updateStartupNotice();
  show('settings'); status('Selecciona el rol de este equipo y la IP del receptor.');
}
// ---- Botón Configuración: menú con Tema claro / Tema oscuro / Conexión ----
const settingsMenu = $('settings-menu');
function menuItems() { return [...settingsMenu.querySelectorAll('.menu-item')]; }
// Muestra el tema al que se cambiará: con el oscuro (predeterminado) ofrece «Tema claro».
function renderTheme(theme) {
  const next = theme === 'light' ? 'dark' : 'light';
  $('theme-toggle-label').textContent = next === 'light' ? 'Tema claro' : 'Tema oscuro';
  $('theme-toggle-hint').textContent = next === 'light' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
  $('theme-toggle').dataset.next = next;
}
let themeTimer = null;
function toggleTheme() {
  const root = document.documentElement;
  root.classList.add('theme-changing');
  renderTheme(LumaTheme.set($('theme-toggle').dataset.next));
  clearTimeout(themeTimer);
  themeTimer = setTimeout(() => root.classList.remove('theme-changing'), 450);
}
function openMenu(focusFirst = false) {
  renderTheme(LumaTheme.get());
  const bounds = $('page-settings').getBoundingClientRect();
  settingsMenu.style.top = Math.round(bounds.bottom + 4) + 'px';
  settingsMenu.style.right = Math.max(8, Math.round(window.innerWidth - bounds.right)) + 'px';
  settingsMenu.hidden = false;
  $('page-settings').setAttribute('aria-expanded', 'true');
  setUpdateBadge(latestUpdate);
  if (focusFirst) menuItems()[0].focus();
}
function closeMenu(returnFocus = false) {
  if (settingsMenu.hidden) return;
  settingsMenu.hidden = true;
  $('page-settings').setAttribute('aria-expanded', 'false');
  if (returnFocus) $('page-settings').focus();
}
// La tuerca abre el menú de configuración en Inicio y en la configuración de Transmitir pantalla; en las demás secciones,
// la configuración propia de esa sección. Un segundo clic en la tuerca lo cierra.
const gearOpensMenu = () => currentPage === 'home' || currentPage === 'settings';
$('page-settings').addEventListener('keydown', event => { if (event.key === 'ArrowDown' && gearOpensMenu()) { event.preventDefault(); openMenu(true); } });
// El menú queda abierto para ver deslizarse el interruptor y la nueva etiqueta.
$('theme-toggle').onclick = toggleTheme;
// Preferencias del menú lateral (todas las secciones): tema, clima y actualizaciones.
$('menu-update').onclick = () => { closeNav(); void openUpdates(); };
$('menu-weather').onclick = () => { closeNav(); void openWeather(); };
// Tuerca en Inicio: configuración de cada módulo.
$('menu-connection').onclick = () => { closeMenu(); openSettings(); };
$('menu-vpn').onclick = () => { closeMenu(); $('vpn-settings').click(); };
// Accesos directos del menú principal.
// Conexión remota (tipo AnyDesk / RustDesk): por ahora solo el módulo, en desarrollo.
$('home-remote').onclick = () => openLab('remote', true);
settingsMenu.addEventListener('keydown', event => {
  const items = menuItems(); const index = items.indexOf(document.activeElement);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
  else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); items[event.key === 'Home' ? 0 : items.length - 1].focus(); }
  else if (event.key === 'Tab') closeMenu();
});
// Escape cierra el menú esté donde esté el foco (al abrirlo con el mouse queda en el botón).
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !settingsMenu.hidden) { event.preventDefault(); event.stopPropagation(); closeMenu(true); } }, true);
document.addEventListener('pointerdown', event => { if (!settingsMenu.hidden && !settingsMenu.contains(event.target) && !$('page-settings').contains(event.target)) closeMenu(); });
window.addEventListener('resize', () => closeMenu());
window.addEventListener('blur', () => closeMenu());
renderTheme(LumaTheme.get());
$('settings-cancel').onclick = () => { if (formInDialog()) closeConnectionDialog(); else void initialize(); };
$('settings-form').onsubmit = async event => {
  event.preventDefault();
  try {
    const fromDialog = formInDialog();
    configuration = await api.saveConfiguration({ role: document.querySelector('input[name="role"]:checked').value, receiverHost: $('receiver-ip').value.trim(), quality: $('quality').value, autoStartReceiver: $('auto-start').checked });
    // Desde el selector: si el equipo sigue como emisor, se queda en el selector.
    if (fromDialog) { closeConnectionDialog(); if (!configuration.isReceiver) { status('Conexión guardada. Elige qué transmitir.'); return; } }
    await initialize();
  } catch (error) { status(error.message, true); }
};
$('connection-dialog-close').onclick = closeConnectionDialog;
connectionDialog.addEventListener('close', () => { if (!$('picker').hidden) $('page-settings').focus(); });
// Clic en el fondo oscuro del modal: se cierra.
connectionDialog.addEventListener('click', event => { if (event.target === connectionDialog) closeConnectionDialog(); });
// Herramienta VPN: tres formas de conectar desde LumaCast, para probar cuál funciona mejor:
//   1 · Servicio de FortiClient (comando oficial, FortiClient 7.4.6+)
//   2 · FortiClient automático (LumaCast maneja FortiClient en segundo plano)
//   3 · OpenConnect (servicio LumaCast VPN)
// La primera vez se piden usuario y contraseña en LumaCast y se guardan cifrados. La tuerca es para Soporte TI.
let vpnInfo = null, vpnAction = '', vpnClock = 0, vpnPin = '', fortiLatest = null, vpnPendingMethod = 'auto', vpnError = null;
const vpnDialog = $('vpn-dialog');
const VPN_NAMES = { cli: 'Servicio de FortiClient', auto: 'FortiClient', openconnect: 'OpenConnect' };
// ---- Pantalla de carga de la VPN (conectar y desconectar) ----
// El porcentaje sigue los pasos reales que informa la conexión (hitos) y avanza suave entre uno y
// otro sin pasar del siguiente hito; llega a 100 % solo cuando la VPN de verdad conectó o se cerró.
const VPN_MILESTONES = {
  connect: [[/certificado del firewall/i, 8], [/Preparando/i, 14], [/Abriendo FortiClient/i, 24], [/Reiniciando/i, 30], [/bienvenida/i, 38], [/credenciales/i, 52], [/Conectando con FortiClient/i, 68], [/Aceptando el certificado/i, 84]],
  disconnect: [[/Cerrando/i, 12], [/Desconectando/i, 40]]
};
const vpnLoad = { kind: '', shown: 0, target: 0, timer: null, finishing: false };
function vpnLoaderAvatar() {
  const host = $('vpn-loader-avatar');
  if (host.firstElementChild) return;
  const orb = avatarCopy();
  if (orb) { host.append(orb); LumaAvatar.apply(); }
}
function vpnLoaderPaint() {
  const value = Math.round(vpnLoad.shown);
  $('vpn-loader-pct').textContent = value;
  $('vpn-loader-arc').style.strokeDasharray = value + ' 100';
  $('vpn-loader').setAttribute('aria-valuenow', value);
}
function vpnLoaderShow(kind, step) {
  if (vpnLoad.finishing) return;
  if (vpnLoad.kind !== kind) {
    Object.assign(vpnLoad, { kind, shown: 0, target: 4 });
    vpnLoaderAvatar();
    $('vpn-loader').dataset.kind = kind; $('vpn-loader').classList.remove('is-done'); $('vpn-loader').hidden = false;
    $('vpn-loader-title').textContent = kind === 'connect' ? 'Conectando a la VPN…' : 'Desconectando la VPN…';
    clearInterval(vpnLoad.timer);
    vpnLoad.timer = setInterval(() => {
      // Avanza hacia el hito actual y luego, muy lento, hacia el siguiente (nunca llega solo a 100).
      // El proceso principal envía el porcentaje (el mismo que ve la burbuja); sin él, se calcula aquí.
      if (!vpnLoad.finishing && Date.now() - (vpnLoad.remoteAt || 0) < 1500) { vpnLoad.shown += (vpnLoad.remote - vpnLoad.shown) * 0.4; vpnLoaderPaint(); return; }
      const cap = vpnLoad.finishing ? 100 : Math.min(vpnLoad.target + 12, 96);
      const goal = vpnLoad.shown < vpnLoad.target ? vpnLoad.target : cap;
      vpnLoad.shown += Math.max(0, goal - vpnLoad.shown) * (vpnLoad.finishing ? 0.25 : vpnLoad.shown < vpnLoad.target ? 0.12 : 0.012);
      if (vpnLoad.finishing && vpnLoad.shown > 99.4) vpnLoad.shown = 100;
      vpnLoaderPaint();
    }, 80);
  }
  for (const [pattern, value] of VPN_MILESTONES[kind]) if (pattern.test(step || '')) vpnLoad.target = Math.max(vpnLoad.target, value);
  $('vpn-loader-step').textContent = step || (kind === 'connect' ? 'Preparando la conexión…' : 'Cerrando la conexión…');
}
// Éxito: llega a 100 %, muestra «¡Conectado!» o «VPN desconectada» y luego la información.
function vpnLoaderFinish() {
  const kind = vpnLoad.kind;
  vpnLoad.finishing = true; vpnLoad.target = 100;
  $('vpn-loader').classList.add('is-done');
  $('vpn-loader-title').textContent = kind === 'connect' ? '¡Conectado a la VPN!' : 'VPN desconectada';
  $('vpn-loader-step').textContent = kind === 'connect' ? 'Cargando la información de la conexión…' : 'Tu equipo salió de la red de la empresa.';
  setTimeout(() => { vpnLoaderHide(); renderVpn(null); }, 1500);
}
function vpnLoaderHide() {
  clearInterval(vpnLoad.timer);
  Object.assign(vpnLoad, { kind: '', shown: 0, target: 0, timer: null, finishing: false });
  $('vpn-loader').hidden = true;
}
function vpnBytes(value) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = Number(value) || 0, unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit++; }
  return (unit ? size.toFixed(size < 10 ? 2 : 1) : size) + ' ' + units[unit];
}
function vpnElapsed(since) {
  const start = Date.parse(since || '');
  if (!Number.isFinite(start)) return '—';
  const total = Math.max(0, Math.floor((Date.now() - start) / 1000)), h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, sec = total % 60;
  return h ? h + ' h ' + String(m).padStart(2, '0') + ' min' : m ? m + ' min ' + String(sec).padStart(2, '0') + ' s' : sec + ' s';
}
// ¿Se puede usar cada opción en este equipo? Devuelve el texto de estado de su tarjeta.
function vpnMethodState(method) {
  const forti = vpnInfo?.forti, service = vpnInfo?.service;
  if (method === 'cli') return forti?.cli ? { ok: true, text: 'Disponible · FortiClient ' + forti.version } : { ok: false, text: forti?.installed ? 'Necesita FortiClient 7.4.6 o superior (este equipo: ' + (forti.version || '—') + ')' : 'FortiClient VPN no está instalado' };
  if (method === 'auto') return !forti?.installed ? { ok: false, text: 'FortiClient VPN no está instalado' } : !vpnInfo.applied ? { ok: false, text: 'Falta aplicar la conexión en FortiClient (tuerca)' } : { ok: true, text: 'VPN lista para conectar' };
  // Si falta, está desactualizado o sin la conexión, LumaCast lo prepara al conectar (Windows pide permiso).
  return !service?.installed ? { ok: true, text: 'Al conectar se instala el servicio LumaCast VPN (pide permiso de Windows)' }
    : service.outdated ? { ok: true, text: 'Al conectar se actualiza el servicio LumaCast VPN (pide permiso de Windows)' }
    : !service.available || !service.configured ? { ok: true, text: 'Al conectar se prepara el servicio LumaCast VPN (puede pedir permiso de Windows)' }
    : { ok: true, text: 'Disponible · servicio LumaCast VPN ' + (service.version || '') };
}
function renderVpn(info, message = '', error = false) {
  if (info) vpnInfo = info;
  if (message || info) vpnError = message ? { message, error } : null;
  const config = vpnInfo?.config, connection = vpnInfo?.connection, busyStep = vpnInfo?.busy;
  const working = vpnAction || busyStep?.method || '';
  let state = 'checking', title = 'Revisando la VPN…', detail = '';
  if (vpnInfo && !vpnInfo.forti?.installed && !working) { state = 'missing'; title = 'FortiClient VPN no está instalado'; detail = 'Pulsa «Instalar FortiClient»: LumaCast descarga la versión más reciente del sitio oficial de Fortinet y la instala (Windows pide permiso una vez). La opción 3 funciona sin FortiClient.'; }
  else if (vpnInfo && !config?.configured) { state = 'setup'; title = 'Falta configurar la conexión'; detail = 'Soporte TI: pulsa la tuerca y guarda los datos del firewall.'; }
  else if (vpnInfo && connection?.connected) { state = 'connected'; title = 'Conectado a la VPN «' + config.name + '»'; detail = 'Tu equipo está en la red de la empresa.'; }
  else if (vpnInfo && working) { state = 'connecting'; title = busyStep?.step || 'Conectando…'; detail = VPN_NAMES[working] ? 'Opción: ' + VPN_NAMES[working] : ''; }
  else if (vpnInfo) { state = 'ready'; title = 'VPN lista para conectar'; detail = 'Conexión «' + config.name + '»' + (vpnInfo.savedUser ? ' · usuario ' + vpnInfo.savedUser : ' · te pedirá usuario y contraseña la primera vez') + '.'; }
  if (vpnError && !working && !connection?.connected) { title = vpnError.message; detail = ''; if (vpnError.error) state = 'error'; }
  // Pantalla de carga mientras se conecta o desconecta; al terminar bien, cierra con 100 %.
  const loadKind = working ? (working === 'disconnect' || busyStep?.kind === 'disconnect' ? 'disconnect' : 'connect') : '';
  if (loadKind) vpnLoaderShow(loadKind, busyStep?.step);
  else if (vpnLoad.kind && !vpnLoad.finishing) {
    const ok = vpnLoad.kind === 'connect' ? !!connection?.connected : !connection?.connected && !vpnError?.error;
    if (ok) vpnLoaderFinish(); else vpnLoaderHide();
  }
  const loading = !!vpnLoad.kind;
  // Lista para conectar: solo el botón redondo (la tarjeta queda para conectado, errores y avisos).
  $('vpn-hero').hidden = loading || state === 'ready';
  $('vpn-hero').classList.toggle('is-connected', state === 'connected');
  // Distribución de la página según lo que se ve (lista, cargando, conectada u otro aviso).
  $('vpn').dataset.view = loading ? 'loading' : state === 'connected' ? 'connected' : state === 'ready' || (state === 'error' && config?.configured) ? 'ready' : 'other';
  $('vpn-methods').hidden = loading || !!connection?.connected || state === 'setup' || state === 'missing' || state === 'checking';
  $('vpn-main-title').textContent = 'Conexión VPN ' + (config?.name || 'TSG Quilicura');
  $('vpn-main-help').textContent = config?.configured ? 'Conexión «' + config.name + '»' + (vpnInfo?.savedUser ? ' · usuario ' + vpnInfo.savedUser : ' · la primera vez te pedirá usuario y contraseña') + '.' : '';
  $('vpn-card').dataset.state = state;
  $('vpn-state').textContent = title; $('vpn-detail').textContent = detail; $('vpn-note').textContent = '';
  for (const button of document.querySelectorAll('.vpn-method')) {
    const method = button.dataset.method, info2 = vpnInfo ? vpnMethodState(method) : { ok: false, text: '' };
    const active = !!connection?.connected && vpnInfo.method === method, busyHere = working === method;
    button.classList.toggle('is-busy', busyHere);
    button.classList.toggle('is-active', active);
    button.dataset.tone = active ? 'ok' : info2.ok ? '' : 'warn';
    $('vpn-methods').querySelector('[data-status]').textContent = busyHere ? (busyStep?.step || 'Conectando…') : active ? 'Conectada' : info2.text;
    button.disabled = !vpnInfo || !config?.configured || !!working || !!connection?.connected || !info2.ok;
  }
  $('vpn-connect').hidden = !connection?.connected && working !== 'disconnect';
  $('vpn-connect').disabled = !!working;
  $('vpn-connect').classList.toggle('is-busy', working === 'disconnect');
  $('vpn-connect-label').textContent = working === 'disconnect' || busyStep?.step === 'Desconectando…' ? 'Desconectando…' : 'Desconectar VPN';
  // Sin FortiClient: botón para instalarlo (el instalador de LumaCast también lo hace).
  $('vpn-open-forti').hidden = !(state === 'missing');
  $('vpn-open-forti').textContent = 'Instalar FortiClient';
  $('vpn-facts').hidden = state !== 'connected' || loading;
  $('vpn-connect').closest('.vpn-actions').hidden = loading;
  clearInterval(vpnClock);
  if (state === 'connected') {
    $('vpn-ip').textContent = connection.ip || '—';
    $('vpn-name-shown').textContent = config.name;
    $('vpn-user-shown').textContent = vpnInfo.savedUser || '—';
    $('vpn-target').textContent = config.server + ':' + config.port;
    // Duración cada segundo; bytes recibidos y enviados cada 3 s (mientras se ve el panel).
    let ticks = 0;
    const tick = () => {
      $('vpn-time').textContent = vpnElapsed(connection.since);
      if (ticks++ % 3 === 0 && !$('vpn').hidden) api.vpnTraffic?.().then(traffic => {
        $('vpn-received').textContent = traffic ? vpnBytes(traffic.received) : '—';
        $('vpn-sent').textContent = traffic ? vpnBytes(traffic.sent) : '—';
      }).catch(() => {});
    };
    tick(); vpnClock = setInterval(tick, 1000);
  }
}
// Estado que envía el proceso principal en tiempo real (pasos de la conexión, conectado, desconectado).
function vpnUpdate(info) {
  const was = vpnInfo?.connection?.connected, now = info?.connection?.connected;
  vpnInfo = info; renderVpn(null);
  if (now && !was) status('VPN conectada: ' + (info.connection.ip || ''));
  else if (!now && was) status('VPN desconectada.');
}
async function refreshVpn(message) {
  try { renderVpn(await api.vpnStatus(), message); } catch (error) { renderVpn(null, cleanError(error), true); }
}
async function openVpn() {
  if (busy) return;
  show('vpn'); status('Herramienta VPN.');
  renderVpn(null);
  $('vpn-back').focus();
  await refreshVpn();
}
$('home-vpn').onclick = () => { if (!busy) void openVpn(); };
$('vpn-back').onclick = () => { void initialize(); };
$('vpn-back-top').onclick = () => { if (!busy) void initialize(); };
// Conectar con una opción. credentials: del formulario, o null para usar las guardadas.
async function vpnConnect(method, credentials = null) {
  vpnPendingMethod = method; vpnAction = method; vpnError = null; renderVpn(null);
  try {
    const info = await api.connectVpn(method, credentials);
    vpnAction = '';
    if (info.needsCredentials) { renderVpn(info); openVpnLogin(info.message); return false; }
    renderVpn(info);
    if (info.connection?.connected) status('VPN conectada: ' + (info.connection.ip || ''));
    return true;
  } catch (error) { vpnAction = ''; renderVpn(null, cleanError(error), true); return false; }
}
for (const button of document.querySelectorAll('.vpn-method')) button.onclick = () => { if (!vpnAction) void vpnConnect(button.dataset.method); };
$('vpn-connect').onclick = async () => {
  if (vpnAction || !vpnInfo?.connection?.connected) return;
  vpnAction = 'disconnect'; renderVpn(null);
  try { const info = await api.disconnectVpn(); vpnAction = ''; renderVpn(info); status('VPN desconectada.'); }
  catch (error) { vpnAction = ''; renderVpn(null, cleanError(error), true); }
};
$('vpn-open-forti').onclick = () => { void fortiClientAction('install'); };
// Formulario de inicio de sesión de la VPN (dentro de LumaCast).
const vpnLogin = $('vpn-login');
function openVpnLogin(message = '') {
  $('vpn-login-method').textContent = 'CONEXIÓN VPN ' + (vpnInfo?.config?.name || 'TSG QUILICURA').toUpperCase();
  $('vpn-login-state').textContent = message || 'Tu usuario y contraseña de la VPN (los mismos de FortiClient).';
  $('vpn-login-state').classList.toggle('is-error', !!message);
  $('vpn-user').value = vpnInfo?.savedUser || $('vpn-user').value || '';
  $('vpn-pass').value = '';
  if (!vpnLogin.open) vpnLogin.showModal();
  $($('vpn-user').value ? 'vpn-pass' : 'vpn-user').focus();
}
$('vpn-login-form').onsubmit = async event => {
  event.preventDefault();
  const credentials = { username: $('vpn-user').value, password: $('vpn-pass').value, remember: $('vpn-remember').checked };
  $('vpn-pass').value = '';
  vpnLogin.close();
  await vpnConnect(vpnPendingMethod, credentials);
};
$('vpn-login-cancel').onclick = () => vpnLogin.close();
$('vpn-login-close').onclick = () => vpnLogin.close();
vpnLogin.addEventListener('close', () => { $('vpn-pass').value = ''; });
// Servicio LumaCast VPN (opción 3): instalar o actualizar desde la tuerca.
function renderVpnService() {
  const service = vpnInfo?.service;
  $('vpn-service-version').textContent = 'Servicio LumaCast VPN (opción 3): ' + (!service?.installed ? 'no instalado' : (service.running ? 'en marcha' : 'detenido') + (service.version ? ' · versión ' + service.version : '') + (service.outdated ? ' · hay una versión nueva (se instala al conectar o con «Reinstalar»)' : ''));
  $('vpn-service-install').textContent = service?.installed ? 'Reinstalar servicio' : 'Instalar servicio';
}
$('vpn-service-install').onclick = async () => {
  $('vpn-service-install').disabled = true;
  $('vpn-service-version').textContent = 'Instalando el servicio LumaCast VPN… acepta el permiso de Windows.';
  try { renderVpn(await api.installVpnService()); renderVpnService(); status('Servicio LumaCast VPN instalado.'); }
  catch (error) { renderVpnService(); $('vpn-service-version').textContent += ' · ' + cleanError(error); }
  finally { $('vpn-service-install').disabled = false; }
};
// Instalar / buscar actualización / actualizar FortiClient VPN (script oficial compartido con el instalador).
let fortiBusy = false;
async function fortiClientAction(mode) {
  if (vpnAction || fortiBusy) return;
  fortiBusy = true; $('vpn-forti-update').disabled = true;
  const label = { install: 'Instalando FortiClient VPN… acepta el permiso de Windows (puede tardar unos minutos).', latest: 'Buscando la última versión de FortiClient VPN…', update: 'Actualizando FortiClient VPN… acepta el permiso de Windows (puede tardar unos minutos).' }[mode];
  if (mode === 'install') renderVpn(null, label); else $('vpn-forti-version').textContent = label;
  try {
    const info = await api.fortiClient(mode);
    const result = info.result || {};
    fortiBusy = false; renderVpn(info);
    if (mode === 'latest') fortiLatest = result.latest || null;
    if (mode === 'update') fortiLatest = null;
    renderFortiVersion(mode === 'latest' ? (result.latest && newerVersion(result.latest, info.forti.version) ? 'Hay una versión nueva: ' + result.latest : 'Al día: la última versión publicada es ' + (result.latest || info.forti.version) + '.') : result.updated ? 'Actualizado a ' + info.forti.version + '.' : result.upToDate ? 'FortiClient ya tiene la última versión.' : '');
    if (mode === 'install') status('FortiClient VPN instalado.');
  } catch (error) {
    fortiBusy = false;
    if (mode === 'install') renderVpn(null, cleanError(error), true); else { renderVpn(null); renderFortiVersion(cleanError(error)); }
  } finally { $('vpn-forti-update').disabled = false; }
}
const newerVersion = (a, b) => { const x = String(a).split('.').map(Number), y = String(b || '').split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
function renderFortiVersion(message = '') {
  const forti = vpnInfo?.forti;
  const update = !!(forti?.installed && fortiLatest && newerVersion(fortiLatest, forti.version));
  $('vpn-forti-version').textContent = (forti?.installed ? (forti.name || 'FortiClient VPN') + ' ' + (forti.version || '') : 'FortiClient VPN no está instalado') + (message ? ' · ' + message : '');
  $('vpn-forti-update').textContent = !forti?.installed ? 'Instalar FortiClient' : update ? 'Actualizar a ' + fortiLatest : 'Buscar actualización';
  $('vpn-forti-update').dataset.mode = !forti?.installed ? 'install' : update ? 'update' : 'latest';
}
$('vpn-forti-update').onclick = () => { void fortiClientAction($('vpn-forti-update').dataset.mode || 'latest'); };
// Tuerca (Soporte TI): conexión, certificado del firewall y FortiClient.
function showVpnPin(text) { $('vpn-cert').textContent = text; }
function fillVpnForm() {
  renderFortiVersion(); renderVpnService();
  const config = vpnInfo?.config || {};
  // Sin configuración guardada se proponen los datos de la conexión que ya existe en FortiClient.
  const existing = !config.configured && vpnInfo?.forti?.tunnels?.find(item => item.server);
  const [existingHost, existingPort] = existing ? existing.server.split(':') : [];
  $('vpn-name').value = existing ? existing.name : config.name || 'Empresa'; $('vpn-server').value = existing ? existingHost : config.server || ''; $('vpn-port').value = existing ? existingPort || 443 : config.port || 443;
  $('vpn-saved-user').textContent = vpnInfo?.savedUser ? 'Usuario guardado (cifrado): ' + vpnInfo.savedUser : 'Sin usuario guardado en este equipo.';
  $('vpn-forget').hidden = !vpnInfo?.savedUser;
  vpnPin = config.pin || '';
  showVpnPin(vpnPin ? 'Huella guardada: ' + vpnPin : 'Sin leer. LumaCast solo conectará si el firewall presenta este certificado.');
  $('vpn-config-state').classList.remove('is-error');
  $('vpn-config-state').textContent = !vpnInfo ? 'Cargando…' : !vpnInfo.forti?.installed ? 'FortiClient VPN no está instalado: puedes guardar los datos y aplicarlos cuando esté.' : vpnInfo.applied ? 'Conexión aplicada en FortiClient ' + (vpnInfo.forti.version || '') + '.' : config.configured ? 'Datos guardados; falta aplicarlos en FortiClient.' : 'Escribe el servidor y el puerto del firewall y pulsa «Leer certificado».';
}
$('vpn-settings').onclick = () => { if (vpnDialog.open) return; fillVpnForm(); vpnDialog.showModal(); $(vpnInfo?.config?.configured ? 'vpn-dialog-close' : 'vpn-server').focus(); };
for (const id of ['vpn-server', 'vpn-port']) $(id).addEventListener('input', () => { if (vpnPin) { vpnPin = ''; showVpnPin('El servidor cambió: vuelve a leer el certificado.'); } });
function setVpnFormBusy(value) { for (const id of ['vpn-name', 'vpn-server', 'vpn-port', 'vpn-read-cert', 'vpn-save', 'vpn-forti-update', 'vpn-service-install']) $(id).disabled = value; }
const vpnFormInput = () => ({ name: $('vpn-name').value, server: $('vpn-server').value, port: $('vpn-port').value, pin: vpnPin });
$('vpn-read-cert').onclick = async () => {
  setVpnFormBusy(true); showVpnPin('Consultando el certificado del servidor…');
  $('vpn-config-state').classList.remove('is-error');
  try {
    const cert = await api.readVpnCertificate(vpnFormInput());
    vpnPin = cert.pin;
    showVpnPin('Huella: ' + cert.pin + ' · Emitido a ' + (cert.subject || '—') + ' por ' + (cert.issuer || '—') + (cert.validTo ? ' · vence ' + cert.validTo : '') + '. Comprueba que corresponde al firewall de la empresa.');
  } catch (error) { vpnPin = ''; showVpnPin(cleanError(error)); }
  finally { setVpnFormBusy(false); }
};
$('vpn-form').onsubmit = async event => {
  event.preventDefault();
  setVpnFormBusy(true); $('vpn-config-state').classList.remove('is-error');
  $('vpn-config-state').textContent = 'Aplicando en FortiClient… acepta el permiso de administrador de Windows.';
  try {
    const info = await api.saveVpnConfig(vpnFormInput());
    renderVpn(info); fillVpnForm();
    // Guardado y aplicado: se cierra la tuerca y el panel queda listo para «Conectar VPN».
    if (info.applied) { vpnDialog.close(); status('Conexión «' + info.config.name + '» guardada y aplicada en FortiClient.'); $('vpn-connect').focus(); return; }
    $('vpn-config-state').textContent = info.applied ? 'Listo: la conexión «' + info.config.name + '» quedó en FortiClient. Los usuarios ya pueden pulsar «Conectar VPN».' : info.forti.installed ? 'Guardado, pero FortiClient aún no muestra la conexión.' : 'Guardado. Se aplicará en FortiClient cuando esté instalado.';
  } catch (error) { $('vpn-config-state').textContent = cleanError(error); $('vpn-config-state').classList.add('is-error'); }
  finally { setVpnFormBusy(false); }
};
$('vpn-forget').onclick = async () => {
  try { renderVpn(await api.forgetVpnCredentials()); fillVpnForm(); status('Usuario y contraseña de la VPN borrados de este equipo.'); } catch (error) { status(cleanError(error)); }
};
$('vpn-dialog-close').onclick = () => vpnDialog.close();
vpnDialog.addEventListener('close', () => { if (!$('vpn').hidden) $('vpn-settings').focus(); });
vpnDialog.addEventListener('click', event => { if (event.target === vpnDialog) vpnDialog.close(); });
// Clima: se muestra al abrir, sin pedir nada (Open-Meteo sin clave; OpenWeather si hay clave en
// «Avanzado»). El usuario solo puede cambiar la comuna, ciudad o país. La clave solo se envía al
// proceso principal, que la cifra; nunca vuelve a esta ventana.
const weatherDialog = $('weather-dialog');
const WEATHER_ICONS = {
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>',
  partly: '<path d="M8 3.5v1.6M3.5 8h1.6M4.8 4.8l1.1 1.1M11.2 4.8l-1.1 1.1"/><path d="M5.6 11a3.3 3.3 0 1 1 5.9-2.6"/><path d="M8 20h9.5a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.3A2.9 2.9 0 0 0 8 20Z"/>',
  'partly-night': '<path d="M11.5 8.6A4.5 4.5 0 0 1 5 4.2a4.5 4.5 0 1 0 6.5 4.4Z"/><path d="M8 20h9.5a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.3A2.9 2.9 0 0 0 8 20Z"/>',
  cloud: '<path d="M7 19h11a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 19Z"/>',
  fog: '<path d="M7 14h11a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.6"/><path d="M4 17.5h16M6 21h12"/>',
  rain: '<path d="M7 15h11a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 15Z"/><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/>',
  snow: '<path d="M7 15h11a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 15Z"/><path d="M8 19h.01M12 21h.01M16 19h.01"/>',
  storm: '<path d="M7 15h11a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 15Z"/><path d="m12.5 15-2 3.5h3l-2 3.5"/>'
};
function renderWeatherNow(info) {
  const last = info?.last;
  const icon = WEATHER_ICONS[last?.icon] ? last.icon : 'cloud';
  $('weather-now-icon').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + WEATHER_ICONS[icon] + '</svg>';
  $('weather-now-icon').dataset.icon = icon;
  const details = $('weather-now-details'); details.replaceChildren();
  if (last?.ok) {
    $('weather-now-place').textContent = [last.city, last.country].filter(Boolean).join(', ') || 'Tu ubicación';
    $('weather-now-temp').textContent = last.temperature + '°';
    $('weather-now-text').textContent = last.text || '';
    const rows = [['Sensación', last.feelsLike != null ? last.feelsLike + '°' : ''], ['Humedad', last.humidity != null ? last.humidity + '%' : ''],
      ['Viento', last.wind ? `${last.wind.speed} km/h ${last.wind.direction || ''}`.trim() : ''], ['Índice UV', last.uv != null ? String(Math.round(last.uv)) : '']];
    for (const [label, value] of rows) {
      if (!value) continue;
      const box = document.createElement('div'), term = document.createElement('dt'), data = document.createElement('dd');
      term.textContent = label; data.textContent = value; box.append(term, data); details.append(box);
    }
    const time = last.updatedAt ? new Date(last.updatedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '';
    $('weather-now-meta').textContent = [time && 'Actualizado a las ' + time, last.note].filter(Boolean).join(' · ');
  } else {
    $('weather-now-place').textContent = info ? 'No se pudo obtener el clima' : 'Buscando tu ubicación…';
    $('weather-now-temp').textContent = '--'; $('weather-now-text').textContent = '';
    $('weather-now-meta').textContent = info ? 'Revisa la conexión a internet o elige tu comuna abajo.' : '';
  }
  $('weather-now').classList.toggle('is-loading', !info);
  const manual = info?.manual;
  $('weather-place-mode').textContent = manual ? [manual.name, manual.country].filter(Boolean).join(', ') : 'automática';
  $('weather-place-auto').hidden = !manual;
  const provider = last?.provider === 'OpenWeather' ? 'OpenWeather' : 'Open-Meteo';
  $('weather-credit').replaceChildren(provider === 'OpenWeather' ? 'Weather data provided by ' : 'Datos del clima: ', Object.assign(document.createElement('b'), { textContent: provider }));
}
function renderWeatherSettings(info, message = '') {
  if (info) renderWeatherNow(info);
  const state = message || (info?.configured
    ? (info.error ? 'Clave guardada, pero OpenWeather respondió: ' + info.error : 'Clave guardada en este equipo.')
    : 'Sin clave: el clima viene de Open-Meteo.');
  $('weather-state').textContent = state;
  $('weather-state').classList.toggle('is-error', !!(info?.configured && info.error));
  $('weather-clear').hidden = !info?.configured;
  $('weather-save').textContent = info?.configured ? 'Reemplazar clave' : 'Guardar clave';
  $('weather-plan').textContent = info?.configured && info.usage ? `Consultas de este equipo en las últimas 24 h: ${info.usage.used} (tope ${info.usage.budget}). El clima se renueva cada ${info.usage.refreshMinutes} minutos.` : '';
}
async function openWeather() {
  if (weatherDialog.open) return;
  $('weather-key').value = ''; $('weather-search').value = ''; $('weather-results').hidden = true;
  renderWeatherNow(null); renderWeatherSettings(null, '');
  weatherDialog.showModal();
  $('weather-dialog-close').focus();
  try { renderWeatherSettings(await api.weatherSettings()); } catch {}
  try { renderWeatherSettings(await api.weatherNow()); } catch (error) { renderWeatherNow({ last: null }); $('weather-now-meta').textContent = cleanError(error); }
}
async function chooseWeatherPlace(place) {
  $('weather-results').hidden = true; $('weather-search').value = '';
  renderWeatherNow(null);
  try { renderWeatherSettings(await api.setWeatherPlace(place)); } catch (error) { renderWeatherNow({ last: null }); $('weather-now-meta').textContent = cleanError(error); }
}
$('weather-search-form').onsubmit = async event => {
  event.preventDefault();
  const query = $('weather-search').value.trim(), list = $('weather-results');
  if (query.length < 2) { $('weather-search').focus(); return; }
  $('weather-search-go').disabled = true; list.hidden = false;
  list.replaceChildren(Object.assign(document.createElement('li'), { className: 'weather-results-empty', textContent: 'Buscando…' }));
  try {
    const places = await api.searchWeatherPlaces(query);
    list.replaceChildren(...(places.length ? places.map(place => {
      const item = document.createElement('li'), button = document.createElement('button');
      button.type = 'button'; button.className = 'weather-result';
      const name = document.createElement('b'); name.textContent = place.name;
      const where = document.createElement('span'); where.textContent = [place.region, place.country].filter(Boolean).join(', ');
      button.append(name, where); button.onclick = () => { void chooseWeatherPlace(place); };
      item.append(button); return item;
    }) : [Object.assign(document.createElement('li'), { className: 'weather-results-empty', textContent: 'No encontramos ese lugar. Prueba con otro nombre.' })]));
  } catch (error) { list.replaceChildren(Object.assign(document.createElement('li'), { className: 'weather-results-empty', textContent: cleanError(error) })); }
  finally { $('weather-search-go').disabled = false; }
};
$('weather-place-auto').onclick = () => { void chooseWeatherPlace(null); };
const cleanError = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
function setWeatherBusy(value) { for (const id of ['weather-key', 'weather-save', 'weather-clear']) $(id).disabled = value; }
$('weather-form').onsubmit = async event => {
  event.preventDefault();
  const key = $('weather-key').value.trim();
  if (!key) { $('weather-key').focus(); return; }
  setWeatherBusy(true); renderWeatherSettings(null, 'Probando la clave con OpenWeather…');
  try { const info = await api.saveWeatherKey(key); $('weather-key').value = ''; renderWeatherSettings(info); }
  catch (error) { renderWeatherSettings(null, cleanError(error)); }
  finally { setWeatherBusy(false); }
};
$('weather-clear').onclick = async () => {
  setWeatherBusy(true);
  try { renderWeatherSettings(await api.clearWeatherKey()); } catch (error) { renderWeatherSettings(null, cleanError(error)); }
  finally { setWeatherBusy(false); }
};
$('weather-credit').onclick = () => { void api.openWeatherSite(); };
$('weather-dialog-close').onclick = () => weatherDialog.close();
weatherDialog.addEventListener('close', () => { $('weather-key').value = ''; $('page-settings').focus(); });
weatherDialog.addEventListener('click', event => { if (event.target === weatherDialog) weatherDialog.close(); });
// Ayuda del selector (botón ?): explica cada tipo de contenido, el audio y los botones; resalta
// el tipo elegido en las pestañas.
const helpDialog = $('help-dialog');
function openHelp() {
  if (helpDialog.open) return;
  for (const item of helpDialog.querySelectorAll('[data-help]')) item.classList.toggle('is-current', item.dataset.help === sourceKind);
  helpDialog.showModal();
  helpDialog.querySelector('.is-current')?.scrollIntoView({ block: 'nearest' });
  $('help-dialog-close').focus();
}
// ---- Barra superior: menú hamburguesa, ayuda (?) y tuerca de la sección actual ----
// Copia del avatar elegido (sin ids repetidos) para el título de la ventana y la carga de la VPN.
function avatarCopy() {
  const orb = document.querySelector('#home .lava-orb')?.cloneNode(true);
  if (!orb) return null;
  const ids = [...orb.querySelectorAll('[id]')].map(element => element.id), suffix = '-c' + (++avatarCopies);
  for (const element of orb.querySelectorAll('[id]')) element.id += suffix;
  for (const element of orb.querySelectorAll('*')) for (const attr of [...element.attributes]) {
    if (!/url\(#|^#/.test(attr.value)) continue;
    attr.value = attr.value.replace(/url\(#([\w-]+)\)/g, (all, id) => ids.includes(id) ? 'url(#' + id + suffix + ')' : all).replace(/^#([\w-]+)$/, (all, id) => ids.includes(id) ? '#' + id + suffix : all);
  }
  for (const element of orb.querySelectorAll('button, .avatar-edit')) element.remove();
  orb.setAttribute('aria-hidden', 'true');
  return orb;
}
{ const orb = avatarCopy(); if (orb) { $('title-avatar').append(orb); LumaAvatar.apply(); } }
const navDrawer = $('nav-drawer');
function openNav() {
  navDrawer.hidden = false; $('nav-backdrop').hidden = false;
  $('nav-toggle').setAttribute('aria-expanded', 'true');
  for (const item of navDrawer.querySelectorAll('[data-go]')) item.classList.toggle('is-current', item.dataset.go === 'home' ? currentPage === 'home' : (item.dataset.go === 'home-vpn' && currentPage === 'vpn') || (item.dataset.go === 'home-internet' && currentPage === 'internet'));
  for (const item of navDrawer.querySelectorAll('[data-lab]')) item.classList.toggle('is-current', currentPage === 'lab' && labTool === item.dataset.lab);
  if (currentPage === 'lab') setNavLab(true);
  $('nav-lab-toggle').classList.toggle('is-current', currentPage === 'lab' && !labTool);
  requestAnimationFrame(() => navDrawer.classList.add('is-open'));
  navDrawer.querySelector('.nav-item').focus();
}
function closeNav(returnFocus = false) {
  const navDrawer = $('nav-drawer');
  if (navDrawer.hidden) return;
  navDrawer.classList.remove('is-open'); $('nav-backdrop').hidden = true;
  $('nav-toggle').setAttribute('aria-expanded', 'false');
  setTimeout(() => { if (!navDrawer.classList.contains('is-open')) navDrawer.hidden = true; }, 220);
  if (returnFocus) $('nav-toggle').focus();
}
$('nav-toggle').onclick = () => (navDrawer.hidden ? openNav() : closeNav());
$('nav-backdrop').onclick = () => closeNav();
navDrawer.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); closeNav(true); } });
for (const item of navDrawer.querySelectorAll('[data-go]')) item.onclick = () => {
  const target = item.dataset.go; closeNav();
  if (busy) return;
  if (target === 'home') void initialize();
  else if (!$(target).disabled) $(target).click();
};
// Herramientas en desarrollo (tool-lab.js): lista y vista previa de cada una, sin funcionar aún.
let labTool = null, labFromHome = false;
function openLab(id = null, fromHome = false) {
  if (busy) return;
  labFromHome = !!id && fromHome;
  const tool = id ? ToolLab.renderDetail($('lab-detail'), id) : null;
  labTool = tool ? tool.id : null;
  $('lab').dataset.view = tool ? 'detail' : 'list';
  $('lab-list').hidden = !!tool; $('lab-detail').hidden = !tool; $('lab-lead').hidden = !!tool;
  $('lab-title').textContent = tool ? tool.name : 'En desarrollo';
  $('lab-trail').textContent = tool ? 'EN DESARROLLO · ' + tool.name.toUpperCase() : 'HERRAMIENTAS · EN DESARROLLO';
  show('lab'); $('lab').scrollTop = 0;
}
ToolLab.renderList($('lab-list'), openLab);
$('home-lab-count').textContent = ToolLab.tools.length;
$('home-lab').onclick = () => openLab();
$('lab-back').onclick = () => { if (labTool && !labFromHome) openLab(); else void initialize(); };
for (const tool of ToolLab.tools) {
  const item = document.createElement('button'); item.type = 'button'; item.className = 'nav-item nav-lab-item'; item.dataset.lab = tool.id;
  item.append(ToolLab.icon(tool.icon)); const label = document.createElement('span'); label.textContent = tool.name; item.append(label);
  item.onclick = () => { closeNav(); openLab(tool.id); };
  $('nav-lab').append(item);
}
// «En desarrollo»: desplegable con todas las herramientas que vienen.
$('nav-lab-count').textContent = ToolLab.tools.length;
function setNavLab(open) { $('nav-lab').hidden = !open; $('nav-lab-toggle').setAttribute('aria-expanded', String(open)); }
$('nav-lab-toggle').onclick = () => setNavLab($('nav-lab').hidden);
// Tuerca: configuración de la sección actual (VPN → conexión VPN; selector → conexión; resto → conexión).
$('page-settings').onclick = event => {
  if (gearOpensMenu()) { if (settingsMenu.hidden) openMenu(event.detail === 0); else closeMenu(); }
  else if (currentPage === 'vpn') $('vpn-settings').click();
  else if (currentPage === 'lab') labSettings();
  else if (currentPage === 'picker') openConnectionDialog();
  else if (currentPage === 'internet') $('inet-plan-mbps').focus();
  else if (!busy) openSettings();
  $('page-settings').setAttribute('aria-expanded', String(!settingsMenu.hidden));
};
// ? : ayuda de la sección actual.
const pageHelp = $('page-help-dialog');
function helpParagraph(text, className = '') { const p = document.createElement('p'); p.textContent = text; if (className) p.className = className; return p; }
function labSettings() {
  const tool = ToolLab.tools.find(item => item.id === labTool), body = $('page-help-body'); body.replaceChildren();
  $('page-help-eyebrow').textContent = 'CONFIGURACIÓN · EN DESARROLLO';
  $('page-help-title').textContent = tool ? tool.name : 'Herramientas en desarrollo';
  if (tool) {
    body.append(helpParagraph('Cuando esté lista, Soporte TI podrá configurar aquí:'));
    const list = document.createElement('ul'); list.className = 'help-list';
    for (const text of tool.settings) { const li = document.createElement('li'); li.textContent = text; list.append(li); }
    body.append(list);
  } else body.append(helpParagraph('Elige una herramienta para ver qué se podrá configurar.'));
  pageHelp.showModal(); $('page-help-close').focus();
}
$('page-help').onclick = () => {
  if (currentPage === 'picker') { openHelp(); return; }
  const body = $('page-help-body'); body.replaceChildren();
  if (currentPage === 'lab') {
    const tool = ToolLab.tools.find(item => item.id === labTool);
    $('page-help-eyebrow').textContent = 'AYUDA · EN DESARROLLO'; $('page-help-title').textContent = tool ? tool.name : 'En desarrollo';
    body.append(helpParagraph(tool ? tool.help : 'Herramientas nuevas que vienen a LumaCast. Cada una muestra qué hará y qué falta para activarla.'),
      helpParagraph('Vista previa: todavía no funciona.', 'help-meta'));
  } else if (currentPage === 'internet') {
    $('page-help-eyebrow').textContent = 'AYUDA · INTERNET Y CONEXIONES'; $('page-help-title').textContent = 'Internet y conexiones';
    body.append(helpParagraph('«Iniciar» mide el ping, la descarga y la subida, como Speedtest, con los servidores de Cloudflare más cercanos. Tarda unos 20 segundos y usa algo de datos.'),
      helpParagraph('Indica tu plan contratado para saber si la conexión es buena, media o mala respecto a lo que pagas. Por Wi-Fi la velocidad suele ser menor que por cable.'),
      helpParagraph('«Estabilidad en vivo» mide cada 2 segundos cuánto tarda en responder internet y, con la VPN conectada, el servidor de la VPN. Si aparecen cortes solo en la VPN, el problema no es tu internet.'));
  } else if (currentPage === 'vpn') {
    $('page-help-eyebrow').textContent = 'AYUDA · VPN'; $('page-help-title').textContent = 'Conexión VPN';
    body.append(helpParagraph('LumaCast conecta en segundo plano con FortiClient de Fortinet. Tú solo ves el avance.'),
      helpParagraph('La primera vez te pide tu usuario y contraseña de la VPN y los guarda cifrados en este equipo. También puedes conectar y desconectar desde la burbuja VPN de la barra flotante.'),
      helpParagraph(vpnInfo?.forti?.installed ? (vpnInfo.forti.name || 'FortiClient VPN') + ' ' + (vpnInfo.forti.version || '') : 'FortiClient VPN no está instalado', 'help-meta'));
  } else {
    $('page-help-eyebrow').textContent = 'AYUDA'; $('page-help-title').textContent = 'LumaCast';
    body.append(helpParagraph('Elige una herramienta para comenzar: transmitir tu pantalla al receptor o conectar la VPN de la empresa. El tema, el clima y las actualizaciones están en el menú ☰ de arriba a la izquierda; la tuerca configura cada módulo; al minimizar, LumaCast queda en la barra flotante.'),
      helpParagraph('El menú ☰ de arriba a la izquierda tiene las mismas herramientas en cualquier sección.'),
      helpParagraph(configuration?.version ? 'LumaCast ' + configuration.version : '', 'help-meta'));
  }
  pageHelp.showModal(); $('page-help-close').focus();
};
$('page-help-close').onclick = () => pageHelp.close();
pageHelp.addEventListener('click', event => { if (event.target === pageHelp) pageHelp.close(); });
$('help-dialog-close').onclick = () => helpDialog.close();
helpDialog.addEventListener('close', () => { if (!$('picker').hidden) $('page-help').focus(); });
helpDialog.addEventListener('click', event => { if (event.target === helpDialog) helpDialog.close(); });
function renderSources(keepId = null) {
  selectedContent = null;
  $('start-selected').disabled = true;
  $('selected-label').textContent = 'Selecciona el contenido que quieres compartir.';
  $('source-list').replaceChildren();
  $('stop-picker').hidden = !changingSource;
  $('start-selected').textContent = changingSource ? 'Cambiar a esta selección' : 'Transmitir selección';
  $('picker-title').textContent = changingSource ? 'Elige el nuevo contenido' : '¿Qué vamos a transmitir?';
  $('display-settings').hidden = sourceKind !== 'extended';
  const help = {
    screen: 'Se verá toda la pantalla seleccionada, incluidas las notificaciones.',
    window: 'Se comparte una ventana. Para una pestaña de Chrome o Edge, sepárala en una ventana propia y selecciónala aquí. Las ventanas minimizadas se restauran automáticamente al confirmar para poder transmitir su imagen.',
    extended: 'Solo aparecen pantallas secundarias que Windows ya reconoce. Crear una segunda pantalla sin monitor requiere un controlador de pantalla virtual, que esta app no incluye. Usa una ventana para compartir solo tu contenido.'
  };
  // La explicación completa está en la ayuda (?); aquí queda como texto de apoyo de la pestaña.
  for (const button of document.querySelectorAll('[data-kind]')) button.title = help[button.dataset.kind];
  for (const button of document.querySelectorAll('[data-kind]')) button.setAttribute('aria-pressed', String(button.dataset.kind === sourceKind));
  const list = availableSources.filter(source => sourceKind === 'extended' ? source.type === 'screen' && !source.isPrimary : source.type === sourceKind);
  for (const source of list) { const card = addSource(source); if (keepId && source.id === keepId) card.click(); }
  if (!list.length) $('selected-label').textContent = sourceKind === 'extended' ? 'Windows no detecta una segunda pantalla disponible.' : 'No hay fuentes disponibles. Abre la ventana y actualiza la lista.';
}
function addSource(source) {
  const card = document.createElement('button');
  card.className = 'source-card'; card.type = 'button'; card.dataset.type = source.type; card.dataset.sourceId = source.id; card.title = source.name + (source.minimized?' · Minimizada; se restaurará al transmitir':'');
  card.setAttribute('aria-pressed', 'false');
  if (source.thumbnail) { const img = document.createElement('img'); img.src = source.thumbnail; img.alt = ''; card.append(img); }
  if(!source.thumbnail){const placeholder=document.createElement('div');placeholder.className='source-placeholder';placeholder.textContent=source.minimized?'Ventana minimizada':'Sin vista previa';card.append(placeholder);}
  const name = document.createElement('span'); name.textContent = source.name; card.append(name);
  if(source.minimized){const note=document.createElement('small');note.className='source-state';note.textContent='Minimizada · se restaurará al transmitir';card.append(note);}
  card.onclick = () => {
    selectedContent = source;
    for (const other of $('source-list').children) other.setAttribute('aria-pressed', String(other === card));
    $('start-selected').disabled = false;
    $('selected-label').textContent = 'Contenido elegido: ' + source.name;
  };
  $('source-list').append(card);
  return card;
}
async function refreshSources() {
  const request = ++sourceLoadId; const epoch = generation;
  // Muestra al instante la última lista conocida mientras Windows entrega la actual.
  renderSources();
  const cached = availableSources.length > 0;
  $('source-list').setAttribute('aria-busy','true');
  $('refresh-sources').disabled = true; $('refresh-sources').classList.add('is-loading');
  if (!cached) $('selected-label').textContent = 'Buscando pantallas y ventanas…';
  try {
    const sources = await api.sources();
    if (request !== sourceLoadId || epoch !== generation || $('picker').hidden) return;
    const keepId = selectedContent?.id || null;
    availableSources = sources; renderSources(keepId);
  } catch (error) { if (request === sourceLoadId && epoch === generation) status(error.message, true); }
  finally {
    if (request === sourceLoadId && epoch === generation) { $('source-list').setAttribute('aria-busy','false'); $('refresh-sources').disabled = busy; $('refresh-sources').classList.remove('is-loading'); }
  }
}
$('choose-send').onclick = async () => {
  if (busy || !configuration || configuration.isReceiver) return;
  $('audio-choice').hidden = false;
  sourceKind = 'window'; show('picker'); status('Nada se transmite hasta que confirmes la selección.');
  await refreshSources();
};
for (const button of document.querySelectorAll('[data-kind]')) button.onclick = () => { sourceKind = button.dataset.kind; renderSources(); };
$('refresh-sources').onclick = refreshSources;
$('cancel-picker').onclick = () => {
  if (busy) return;
  if (changingSource && stream?.active) { changingSource = false; selectedContent = sharedContent; show('view'); status('Se mantiene el contenido compartido.'); }
  else { selectedContent = null; show('home'); status('Listo para compartir.'); }
};
$('start-selected').onclick = () => { if (!busy && selectedContent) void (changingSource ? replaceSource() : transmitSelected()); };
$('stop-picker').onclick = () => { void reset('Dejaste de compartir la pantalla.'); };
$('change-source').onclick = async () => {
  if (busy || role !== 'sender' || !stream?.active) return;
  $('audio-choice').hidden = true;
  changingSource = true; sourceKind = sharedContent?.type === 'window' ? 'window' : 'screen';
  show('picker'); status('Se sigue transmitiendo el contenido actual hasta confirmar el cambio.');
  await refreshSources();
};
$('display-settings').onclick = () => { void api.displaySettings().catch(error => status(error.message, true)); };
void initialize();

// Internet y conexiones: test de velocidad, datos de la conexión y estabilidad en vivo (internet y VPN).
let speedRunning = false, lastSpeed = null;
const INET_LEVELS = { buena: 'Buena', media: 'Media', mala: 'Mala' };
const STABILITY_LEVELS = { estable: 'Estable', variable: 'Variable', inestable: 'Inestable', midiendo: 'Midiendo…' };
const inetPlan = () => { try { return JSON.parse(localStorage.getItem('lumacast-internet-plan')) || { mbps: 0, kind: 'hogar' }; } catch { return { mbps: 0, kind: 'hogar' }; } };
function savePlan() {
  localStorage.setItem('lumacast-internet-plan', JSON.stringify({ mbps: Number($('inet-plan-mbps').value) || 0, kind: $('inet-plan-kind').value }));
  renderQuality();
}
$('inet-plan-mbps').onchange = savePlan; $('inet-plan-kind').onchange = savePlan;
// Misma regla que src/internet.js (rateSpeed), aquí para recalcular al cambiar el plan sin repetir el test.
function rateSpeedView(result, plan) {
  if (!result) return null;
  const order = ['mala', 'media', 'buena']; let level, reason;
  if (plan.mbps > 0) {
    const ratio = result.download / plan.mbps;
    level = ratio >= 0.7 ? 'buena' : ratio >= 0.4 ? 'media' : 'mala';
    reason = `Descarga al ${Math.round(Math.min(ratio, 9.99) * 100)}% del plan de ${plan.mbps} Mb`;
    if (plan.kind === 'empresa') {
      const up = result.upload / plan.mbps, upLevel = up >= 0.6 ? 'buena' : up >= 0.3 ? 'media' : 'mala';
      if (order.indexOf(upLevel) < order.indexOf(level)) { level = upLevel; reason += `; subida al ${Math.round(up * 100)}%`; }
    }
  } else { level = result.download >= 50 ? 'buena' : result.download >= 15 ? 'media' : 'mala'; reason = 'Sin plan indicado: se compara con valores generales'; }
  if ((result.ping > 150 || result.jitter > 50) && level === 'buena') { level = 'media'; reason += '; latencia alta'; }
  if (result.ping > 400) { level = 'mala'; reason += '; latencia muy alta'; }
  return { level, reason };
}
function renderQuality() {
  const quality = rateSpeedView(lastSpeed, inetPlan());
  $('inet-quality').hidden = !quality;
  if (!quality) return;
  $('inet-quality').dataset.level = quality.level;
  $('inet-quality-label').textContent = 'Calidad ' + INET_LEVELS[quality.level].toLowerCase();
  $('inet-quality-reason').textContent = quality.reason + '.';
}
const fixed = value => (!Number.isFinite(value) ? '—' : value >= 100 ? value.toFixed(0) : value.toFixed(1));
function setGauge(phase, value, unit, fill) {
  $('inet-gauge').dataset.phase = phase;
  $('inet-gauge-phase').textContent = { idle: 'Listo para medir', ping: 'Midiendo ping…', download: 'Descarga', upload: 'Subida', done: 'Test completo' }[phase] || '';
  $('inet-gauge-value').textContent = value;
  $('inet-gauge-unit').textContent = unit;
  // Escala tipo velocímetro (0 a 1000 Mbps, más detalle en lo bajo).
  $('inet-gauge-fill').style.setProperty('stroke-dashoffset', String(100 - Math.max(0, Math.min(100, fill))));
  $('inet-gauge').classList.toggle('is-empty', !(fill > 0.5));
}
const gaugeFill = value => (Number.isFinite(value) && value > 0 ? Math.min(100, Math.sqrt(value / 1000) * 100) : 0);
function renderSpeedProgress(progress) {
  if (!speedRunning || !progress) return;
  if (progress.phase === 'ping') { setGauge('ping', Number.isFinite(progress.value) ? String(progress.value) : '—', 'ms', progress.progress * 100); $('inet-ping').textContent = progress.value ?? '—'; }
  else {
    setGauge(progress.phase, fixed(progress.value), 'Mbps', gaugeFill(progress.value));
    $(progress.phase === 'download' ? 'inet-down' : 'inet-up').textContent = fixed(progress.value);
    $(progress.phase === 'download' ? 'inet-down-mb' : 'inet-up-mb').textContent = fixed(progress.value / 8) + ' MB/s';
  }
  for (const box of document.querySelectorAll('.inet-results [data-key]')) box.classList.toggle('is-active', box.dataset.key === progress.phase);
}
async function runSpeedTest() {
  if (speedRunning) { await api.internetCancel(); return; }
  speedRunning = true; lastSpeed = null; renderQuality();
  $('inet-start').textContent = 'Detener'; $('inet-start').classList.add('is-running');
  for (const id of ['inet-ping', 'inet-down', 'inet-up']) $(id).textContent = '—';
  $('inet-jitter').textContent = 'Variación —'; $('inet-down-mb').textContent = '— MB/s'; $('inet-up-mb').textContent = '— MB/s';
  $('inet-test-state').textContent = 'Midiendo… no cierres esta sección (unos 20 segundos).';
  setGauge('ping', '—', 'ms', 0);
  try {
    const result = await api.internetSpeed();
    lastSpeed = result;
    $('inet-ping').textContent = result.ping; $('inet-jitter').textContent = `Variación ${result.jitter} ms`;
    $('inet-down').textContent = fixed(result.download); $('inet-down-mb').textContent = fixed(result.download / 8) + ' MB/s';
    $('inet-up').textContent = fixed(result.upload); $('inet-up-mb').textContent = fixed(result.upload / 8) + ' MB/s';
    $('inet-server').textContent = result.server;
    setGauge('done', fixed(result.download), 'Mbps ↓', gaugeFill(result.download));
    const time = new Date(result.at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    $('inet-test-state').textContent = `Medido a las ${time}${lastNetwork?.kind === 'wifi' ? ' por Wi-Fi: por cable suele ser más rápido.' : '.'}`;
    renderQuality();
  } catch (error) {
    setGauge('idle', '—', 'Mbps', 0);
    $('inet-test-state').textContent = cleanError(error);
  } finally {
    speedRunning = false;
    $('inet-start').textContent = lastSpeed ? 'Repetir' : 'Iniciar'; $('inet-start').classList.remove('is-running');
    for (const box of document.querySelectorAll('.inet-results [data-key]')) box.classList.remove('is-active');
  }
}
$('inet-start').onclick = () => { void runSpeedTest(); };
let lastNetwork = null, internetVpn = false;
function renderInternetConnection(network = lastNetwork) {
  lastNetwork = network || lastNetwork;
  const net = lastNetwork;
  const local = !net ? 'Detectando…' : net.kind === 'wifi' ? `Wi-Fi${net.ssid ? ' «' + net.ssid + '»' : ''}${net.signal != null ? ' · señal ' + net.signal + '%' : ''}` : net.kind === 'ethernet' ? 'Cable de red' : 'Sin conexión';
  $('inet-conn').textContent = internetVpn ? `VPN conectada · sobre ${local === 'Detectando…' ? 'internet local' : local}` : 'Internet local · ' + local;
}
function sparkline(samples) {
  const width = 300, height = 64, max = Math.max(80, ...samples.map(sample => sample.ms || 0)) * 1.15;
  const step = width / Math.max(1, 89);
  const offset = width - (samples.length - 1) * step;
  let line = '', cuts = '';
  samples.forEach((sample, index) => {
    const x = (offset + index * step).toFixed(1);
    if (Number.isFinite(sample.ms)) line += `${line && !line.endsWith('M') ? 'L' : 'M'}${x} ${(height - (sample.ms / max) * height).toFixed(1)}`;
    else { line += 'M'; cuts += `<rect x="${(x - step / 2).toFixed(1)}" y="0" width="${step.toFixed(1)}" height="${height}" class="inet-cut"/>`; }
  });
  line = line.replace(/M+$/, '').replace(/M+/g, 'M');
  return `<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">${cuts}<path d="${line}" class="inet-line"/></svg>`;
}
function renderStability(series = []) {
  internetVpn = series.some(item => item.id === 'vpn');
  renderInternetConnection();
  const host = $('inet-series');
  const keep = new Set(series.map(item => item.id));
  for (const node of [...host.children]) if (!keep.has(node.dataset.id)) node.remove();
  for (const item of series) {
    let node = host.querySelector(`[data-id="${item.id}"]`);
    if (!node) {
      node = document.createElement('section'); node.className = 'inet-serie'; node.dataset.id = item.id;
      node.innerHTML = '<div class="inet-serie-head"><b class="inet-serie-name"></b><span class="inet-badge"></span></div><div class="inet-chart"></div><dl class="inet-stats"><div><dt>Promedio</dt><dd data-k="average"></dd></div><div><dt>Variación</dt><dd data-k="jitter"></dd></div><div><dt>Pérdida</dt><dd data-k="loss"></dd></div><div><dt>Cortes</dt><dd data-k="cuts"></dd></div></dl>';
      host.append(node);
    }
    node.querySelector('.inet-serie-name').textContent = item.label;
    const badge = node.querySelector('.inet-badge'); badge.textContent = STABILITY_LEVELS[item.level] || item.level; badge.dataset.level = item.level;
    node.querySelector('.inet-chart').innerHTML = sparkline(item.samples);
    const last = item.samples[item.samples.length - 1];
    node.querySelector('[data-k="average"]').textContent = item.average != null ? item.average + ' ms' : '—';
    node.querySelector('[data-k="jitter"]').textContent = item.jitter != null ? item.jitter + ' ms' : '—';
    node.querySelector('[data-k="loss"]').textContent = item.loss + '%';
    node.querySelector('[data-k="cuts"]').textContent = String(item.cuts);
    node.title = last ? (Number.isFinite(last.ms) ? `Última respuesta: ${last.ms} ms` : 'Última medición sin respuesta') : '';
  }
}
function openInternet() {
  if (busy) return;
  show('internet'); status('Internet y conexiones.');
  const plan = inetPlan(); $('inet-plan-mbps').value = String(plan.mbps); if (!$('inet-plan-mbps').value) $('inet-plan-mbps').value = '0'; $('inet-plan-kind').value = plan.kind;
  renderQuality();
  void api.internetWatch(true).then(renderStability).catch(() => {});
  void api.internetInfo().then(info => {
    if (currentPage !== 'internet') return;
    internetVpn = info.vpn; if (info.network) lastNetwork = info.network; renderInternetConnection();
    $('inet-isp').textContent = info.isp || 'No disponible';
    $('inet-place').textContent = [info.city, info.country].filter(Boolean).join(', ') || 'No disponible';
  }).catch(() => { $('inet-isp').textContent = 'No disponible'; $('inet-place').textContent = 'No disponible'; });
  $('internet-back').focus();
}
function stopInternet() { void api.internetWatch(false).catch(() => {}); }
$('home-internet').onclick = openInternet;
$('internet-back').onclick = () => { if (!busy) void initialize(); };
$('picker-back').onclick = () => $('cancel-picker').click();
$('settings-back').onclick = () => $('settings-cancel').click();
