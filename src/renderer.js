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
  // Una función oculta en este equipo no se abre por ningún camino (IA, avisos, barra flotante).
  if (window.LumaFeatures && !LumaFeatures.allowsPage(id)) id = configuration?.isReceiver ? 'receiver' : 'home';
  document.body.classList.toggle('waiting', id === 'receiver');
  document.body.classList.toggle('presenting', id === 'view');
  document.body.classList.toggle('on-home', id === 'home');
  document.body.classList.toggle('on-remote', id === 'remote');
  if (id !== 'picker' && $('help-dialog').open) $('help-dialog').close();
  if (currentPage === 'internet' && id !== 'internet') stopInternet();
  for (const section of ['home', 'receiver', 'view', 'settings', 'picker', 'vpn', 'lab', 'internet', 'osupdates', 'fixall', 'tpm', 'sap', 'voice', 'record', 'remote', 'drivers', 'diag']) $(section).hidden = section !== id;
  currentPage = id; closeNav(); document.body.classList.toggle('has-rail', !['receiver', 'view'].includes(id)); closeRailTip(); paintRail();
  window.LumaMotion?.wake(); // la pantalla nueva parte animada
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
  // El nombre es siempre «Actualizaciones LumaCast»; debajo, la versión instalada o la nueva.
  $('menu-update-hint').textContent = latest ? `Actualización disponible: versión ${latest}` : installed;
  $('menu-update').setAttribute('aria-label', latest ? `Actualizaciones LumaCast: versión ${latest} disponible` : 'Actualizaciones LumaCast: buscar actualización');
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
  if (message.type === 'window-visibility') window.LumaMotion?.setActive(message.visible);
  if (message.type === 'window-focus') window.LumaMotion?.setFocused(message.focused);
  if (message.type === 'os-updates') { renderOsUpdates(message.state); if (currentPage === 'fixall' || currentPage === 'tpm') renderRepairs(); }
  if (message.type === 'repairs') renderRepairs(message.state);
  if (message.type === 'voice') window.LumaVoice?.update(message.update);
  if (message.type === 'record') window.LumaRecord?.update(message.update);
  if (message.type === 'sap') window.LumaSap?.render(message.state);
  if (message.type === 'drivers') { const hadDevices = !!drvView?.devices; drvView = message.state; renderDrivers(); if (!hadDevices && drvView.devices && currentPage === 'drivers') void drvCheckGpu(); }
  if (message.type === 'diag') { diagView = message.state; renderDiag(); }
  if (message.type === 'ai-note') aiAdd(['action', 'error'].includes(message.role) ? message.role : 'note', message.text);
  if (message.type === 'ai-local') {
    if (aiView) aiView.local = { ...aiView.local, pull: message.pull };
    if (message.error && $('ai-dialog').open) $('ai-dialog-message').textContent = message.error;
    if (message.done) { $('ai-dialog-message').textContent = 'La IA local quedó lista con ' + message.done + '.'; void aiInit(true).then(() => $('ai-dialog').open && renderAiProviders()); }
    else if ($('ai-dialog').open) renderAiProviders();
  }
  if (message.type === 'features-open') void LumaFeatures.open();
  if (message.type === 'ai-open' && AI_PAGES[message.page] && LumaFeatures.allowsPage(message.page)) void AI_PAGES[message.page](message);
  if (message.type === 'diag-memory') { $('diag-tool-message').textContent = message.message; }
  if (message.type === 'os-updates-error') { $('osu-message').textContent = message.message; }
  if (message.type === 'internet-stability') renderStability(message.series);
  if (message.type === 'ai-phase' && message.phase === 'task' && aiWaiting) aiWaiting.textContent = WAIT_TASK;
  if (message.type === 'internet-network') renderInternetConnection(message.network);
  if (message.type === 'dock-changed') { dockView = message.state; if ($('dock-dialog').open) renderDock(); }
  if (message.type === 'dock-settings') void openDock(message.section === 'apps');
  if (message.type === 'vpn-progress') { vpnLoad.remote = message.value; vpnLoad.remoteAt = Date.now(); }
  if (message.type === 'vpn-state-error') { status('VPN: ' + message.message); renderVpn(null, message.message, true); }
});
// Herramientas de la barra flotante (burbujas).
function widgetCommand(command, message = {}) {
  closeMenu();
  if (!LumaFeatures.allowsCommand(command)) return;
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
  else if (command === 'bubbles') void openBubbles();
  else if (command === 'dock') void openDock();
  // Burbuja VPN: sin usuario guardado se abre el panel y se piden los datos; con error de usuario, igual.
  else if (command === 'vpn-connect') void openVpn().then(() => { if (!vpnAction && !vpnInfo?.connection?.connected && !vpnInfo?.busy) void vpnConnect('auto'); });
  else if (command === 'vpn-login') void openVpn().then(() => { vpnPendingMethod = 'auto'; openVpnLogin(message.message || ''); });
  else if (command === 'updates') void openUpdates();
  else if (command === 'theme') renderTheme(LumaTheme.get());
  // Las demás abren su sección como desde el inicio.
  else { const item = LumaBubbles.CATALOG.find(entry => entry.command === command && entry.page); if (item) $(item.page).click(); }
}
api.onEvent(message => {
  if (message.type === 'features-open') return;
  if (message.type === 'update-progress' || message.type === 'update-available' || message.type === 'update-none' || message.type === 'widget-command' || message.type.startsWith('internet-') || message.type.startsWith('os-updates') || message.type === 'repairs' || message.type === 'drivers' || message.type === 'diag' || message.type === 'diag-memory' || message.type === 'ai-note' || message.type === 'ai-open' || message.type === 'ai-local' || message.type === 'window-visibility' || message.type === 'window-focus' || message.type === 'vpn-state' || message.type === 'vpn-state-error' || message.type === 'vpn-progress') return;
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
    LumaFeatures.apply(configuration.features);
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
  } catch (error) { LumaFeatures.apply(); status(error.message, true); }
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
// «Volver» regresa a la sección desde donde se abrió.
let settingsFrom = 'home';
function leaveSettings() {
  const from = settingsFrom; settingsFrom = 'home';
  if (configuration?.isReceiver || ['home', 'receiver', 'view'].includes(from)) void initialize();
  // El selector actualiza sus pantallas al abrirse; las demás secciones quedan tal como estaban.
  else if (from === 'picker') $('choose-send').click(); else { show(from); status(''); $('page-settings').focus(); }
}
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
  if (currentPage !== 'settings') settingsFrom = currentPage;
  show('settings'); status('Selecciona el rol de este equipo y la IP del receptor.');
}
// ---- Botón Configuración: menú con Tema claro / Tema oscuro / Conexión ----
const settingsMenu = $('settings-menu');
function menuItems() { return [...settingsMenu.querySelectorAll('.menu-item:not(.feature-off)')]; }
// Muestra el tema al que se cambiará: con el oscuro (predeterminado) ofrece «Tema claro».
function renderTheme(theme) {
  const next = theme === 'light' ? 'dark' : 'light';
  $('theme-toggle-label').textContent = next === 'light' ? 'Tema claro' : 'Tema oscuro';
  $('theme-toggle-hint').textContent = next === 'light' ? 'Ahora: oscuro' : 'Ahora: claro';
  $('theme-toggle').setAttribute('aria-label', next === 'light' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro');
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
// La tuerca abre la configuración propia de la sección (GEAR_PAGES) o, si no tiene, el menú de configuración. Un segundo clic en la tuerca lo cierra.
// Las secciones sin configuración propia abren el mismo menú general: nunca la configuración de otra sección.
const GEAR_PAGES = {
  vpn: () => $('vpn-settings').click(), lab: () => labSettings(), picker: () => openConnectionDialog(),
  internet: () => pointTo('inet-plan-mbps'), fixall: () => { $('fix-advanced').open = true; pointTo('fix-all'); },
  voice: () => pointTo($('voice-options').hidden ? 'voice-title' : 'voice-lang'), record: () => ($('record-options').hidden ? openMenu() : pointTo('record-target')),
  // En el receptor y en la vista de lo recibido, la configuración sí es la de Transmitir pantalla.
  receiver: () => { if (!busy) openSettings(); }, view: () => { if (!busy) openSettings(); }
};
function pointTo(id) { const item = $(id); item.scrollIntoView({ block: 'center' }); item.focus(); item.classList.remove('gear-point'); void item.offsetWidth; item.classList.add('gear-point'); setTimeout(() => item.classList.remove('gear-point'), 1600); }
const gearOpensMenu = () => !LumaFeatures.locked && !GEAR_PAGES[currentPage];
$('page-settings').addEventListener('keydown', event => { if (event.key === 'ArrowDown' && gearOpensMenu()) { event.preventDefault(); openMenu(true); } });
// El menú queda abierto para ver deslizarse el interruptor y la nueva etiqueta.
$('theme-toggle').onclick = toggleTheme;
// Preferencias del menú lateral (todas las secciones): tema, clima y actualizaciones.
$('menu-update').onclick = () => { closeNav(); void openUpdates(); };
$('menu-weather').onclick = () => { closeNav(); void openWeather(); };
// Tuerca en Inicio: configuración de cada módulo.
$('menu-connection').onclick = () => { closeMenu(); openSettings(); };
$('menu-vpn').onclick = () => { closeMenu(); $('vpn-settings').click(); };
$('menu-vpn-install').onclick = () => { closeMenu(); void openVpnInstall(); };
$('menu-profile').onclick = () => { closeMenu(); void openAiDialog('profile'); };
// ---- Instalación de la VPN: instalar o quitar cada parte cuando el usuario quiera ----
let vpnInstallBusy = false;
function renderVpnInstall(message = '') {
  const forti = vpnInfo?.forti, service = vpnInfo?.service;
  const paint = (id, part, version) => {
    const chip = $('vpn-install-' + id + '-chip'), button = $('vpn-install-' + id);
    chip.textContent = !vpnInfo ? 'Revisando…' : part?.installed ? 'Instalado' + (version ? ' · ' + version : '') : 'No instalado'; chip.dataset.tone = part?.installed ? 'ok' : 'none';
    button.textContent = part?.installed ? 'Quitar' : 'Instalar'; button.className = part?.installed ? 'secondary' : 'primary'; button.dataset.mode = part?.installed ? 'remove' : 'install'; delete button.dataset.sure;
    button.disabled = vpnInstallBusy || !vpnInfo;
  };
  paint('forti', forti, forti?.version); paint('service', service, service?.version);
  $('vpn-install-message').textContent = message;
}
async function openVpnInstall() {
  renderVpnInstall(); $('vpn-install-dialog').showModal();
  try { renderVpn(await api.vpnStatus()); renderVpnInstall(); } catch (error) { renderVpnInstall(cleanError(error)); }
}
async function vpnInstallAction(id) {
  const button = $('vpn-install-' + id), remove = button.dataset.mode === 'remove';
  // Quitar se confirma con un segundo clic.
  if (remove && !button.dataset.sure) { button.dataset.sure = '1'; button.textContent = 'Confirmar: quitar'; $('vpn-install-message').textContent = id === 'forti' ? 'Se quitará FortiClient y también las conexiones creadas en él.' : 'Se quitará el servicio alternativo. FortiClient no cambia.'; return; }
  vpnInstallBusy = true; renderVpnInstall((remove ? 'Quitando' : 'Instalando') + '… acepta el permiso de Windows' + (id === 'forti' && !remove ? ' (puede tardar unos minutos).' : '.'));
  let message = '';
  try { renderVpn(id === 'forti' ? await api.fortiClient(remove ? 'uninstall' : 'install') : remove ? await api.removeVpnService() : await api.installVpnService()); message = 'Listo: ' + (remove ? 'se quitó.' : 'quedó instalado.'); }
  catch (error) { message = cleanError(error); }
  finally { vpnInstallBusy = false; renderVpnInstall(message); }
}
for (const id of ['forti', 'service']) $('vpn-install-' + id).onclick = () => void vpnInstallAction(id);
$('vpn-install-close').onclick = () => $('vpn-install-dialog').close();
$('menu-dock').onclick = () => { closeMenu(); void openDock(); };
$('menu-features').onclick = () => { closeMenu(); void LumaFeatures.open(); };
window.addEventListener('features-connection', () => openSettings());
// Si se ocultó la sección abierta, vuelve al inicio (sin cortar una transmisión).
window.addEventListener('features-saved', () => { if (!busy && !stream?.active && !configuration?.isReceiver && currentPage !== 'view' && !LumaFeatures.allowsPage(currentPage)) show('home'); });
$('nav-dock').onclick = () => { closeNav(); void openDock(); };
// ---- Dock del escritorio (solo aparece si se activa aquí) ----
let dockView = null, dockApps = null;
const DOCK_EDGES = { bottom: 'abajo', top: 'arriba', left: 'a la izquierda', right: 'a la derecha' };
async function openDock(apps = false) {
  try { dockView = await api.dockState(); } catch (error) { dockView = { enabled: false, edge: 'bottom', autoHide: false, items: [] }; $('dock-message').textContent = cleanError(error); }
  renderDock();
  if (!$('dock-dialog').open) $('dock-dialog').showModal();
  void findDockApps(); // los iconos se van leyendo antes de abrir la lista
  if (apps) void showDockApps(); else $('dock-dialog-close').focus();
}
function renderDock() {
  const view = dockView || { items: [] };
  $('dock-enabled').checked = !!view.enabled;
  $('dock-options').classList.toggle('is-off', !view.enabled);
  for (const button of document.querySelectorAll('[data-edge]')) button.setAttribute('aria-pressed', String(button.dataset.edge === view.edge));
  $('dock-autohide').checked = !!view.autoHide;
  $('dock-count').textContent = view.items.length ? '(' + view.items.length + ')' : '';
  const list = $('dock-list'); list.replaceChildren();
  if (!view.items.length) { const empty = document.createElement('li'); empty.className = 'dock-empty'; empty.textContent = 'Todavía no hay accesos: agrega una app, un programa, un archivo o una carpeta.'; list.append(empty); }
  view.items.forEach((item, index) => {
    const row = document.createElement('li'); row.className = 'dock-row' + (item.missing ? ' missing' : ''); row.dataset.id = item.id;
    const icon = document.createElement('img'); icon.alt = ''; if (item.icon) icon.src = item.icon; else icon.className = 'dock-noicon';
    const text = document.createElement('span'); text.className = 'dock-row-text';
    const name = document.createElement('b'); name.textContent = item.name;
    const where = document.createElement('small'); where.textContent = item.missing ? 'No se encuentra: ' + item.path : item.path;
    text.append(name, where);
    const tools = document.createElement('span'); tools.className = 'dock-row-tools';
    const button = (label, title, disabled, action) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'icon-button'; b.textContent = label; b.title = title; b.setAttribute('aria-label', title + ': ' + item.name); b.disabled = disabled; b.onclick = action; tools.append(b); };
    button('↑', 'Subir', index === 0, () => dockDo(api.dockMove(item.id, index - 1)));
    button('↓', 'Bajar', index === view.items.length - 1, () => dockDo(api.dockMove(item.id, index + 1)));
    button('✕', 'Quitar', false, () => dockDo(api.dockRemove(item.id)));
    row.append(icon, text, tools); list.append(row);
  });
}
async function dockDo(promise, done = '') {
  try { const result = await promise; if (result && Array.isArray(result.items)) dockView = result; else dockView = await api.dockState(); $('dock-message').textContent = done; renderDock(); return result; }
  catch (error) { $('dock-message').textContent = cleanError(error); }
}
$('dock-enabled').onchange = () => dockDo(api.dockUpdate({ enabled: $('dock-enabled').checked }), $('dock-enabled').checked ? 'El dock quedó ' + DOCK_EDGES[dockView?.edge || 'bottom'] + ' en tu escritorio.' : 'El dock se ocultó.');
for (const button of document.querySelectorAll('[data-edge]')) button.onclick = () => dockDo(api.dockUpdate({ edge: button.dataset.edge }), 'El dock ahora está ' + DOCK_EDGES[button.dataset.edge] + '.');
$('dock-autohide').onchange = () => dockDo(api.dockUpdate({ autoHide: $('dock-autohide').checked }));
$('dock-add-file').onclick = async () => { const result = await dockDo(api.dockPick('file')); if (result?.added) $('dock-message').textContent = result.added === 1 ? 'Se agregó 1 acceso.' : 'Se agregaron ' + result.added + ' accesos.'; };
$('dock-add-folder').onclick = async () => { const result = await dockDo(api.dockPick('folder')); if (result?.added) $('dock-message').textContent = 'Carpeta agregada.'; };
$('dock-add-app').onclick = () => { if ($('dock-apps').hidden) void showDockApps(); else $('dock-apps').hidden = true; };
$('dock-dialog-close').onclick = () => $('dock-dialog').close();
// Tarjeta para elegir (apps del dock y burbujas): todas del mismo tamaño, con ícono, nombre y estado.
function pickCard({ name, icon, tag, added = false, className = '', action }) {
  const row = document.createElement('li'), b = document.createElement('button'); b.type = 'button'; b.className = 'pick-card ' + className; b.disabled = added; b.title = name;
  const text = document.createElement('span'); text.className = 'pick-name'; text.textContent = name; const small = document.createElement('small'); small.textContent = tag; b.append(icon, text, small); b.onclick = action; row.append(b); return row;
}
const dockIcons = new Map();
function appIcon(app) {
  const box = document.createElement('span'); box.className = 'pick-icon'; box.dataset.path = app.path; box.setAttribute('aria-hidden', 'true');
  // Mientras llega el ícono de Windows (o si no tiene), la inicial con un color propio.
  box.textContent = app.name.trim()[0]?.toUpperCase() || '?'; box.style.setProperty('--hue', [...app.name].reduce((sum, letter) => sum + letter.charCodeAt(0) * 7, 0) % 360); paintIcon(box); return box;
}
function paintIcon(box) { const src = dockIcons.get(box.dataset.path); if (!src) return; const img = document.createElement('img'); img.alt = ''; img.src = src; box.replaceChildren(img); box.classList.add('has-icon'); }
// Primero una tanda chica (lo que se ve) y después el resto.
let dockIconsBusy = false;
async function loadDockIcons() {
  if (dockIconsBusy) return; dockIconsBusy = true;
  try {
    for (let size = 24; ; size = 100) {
      const seen = [...document.querySelectorAll('#dock-app-list .pick-icon')].map(box => box.dataset.path), part = [...new Set([...seen, ...(dockApps || []).map(app => app.path)])].filter(file => !dockIcons.has(file)).slice(0, size);
      if (!part.length || !$('dock-dialog').open) break;
      let icons = {}; try { icons = await api.dockAppIcons(part); } catch { /* quedan las iniciales */ }
      for (const file of part) dockIcons.set(file, icons[file] || ''); for (const box of document.querySelectorAll('#dock-app-list .pick-icon:not(.has-icon)')) paintIcon(box);
    }
  } finally { dockIconsBusy = false; }
}
async function findDockApps() { if (!dockApps) { try { dockApps = await api.dockApps(); } catch { dockApps = []; } } void loadDockIcons(); }
async function showDockApps() {
  $('dock-apps').hidden = false; $('dock-app-search').value = ''; $('dock-app-search').focus();
  if (!dockApps) { $('dock-app-count').textContent = 'Buscando apps instaladas…'; $('dock-app-list').replaceChildren(); await findDockApps(); }
  renderDockApps();
}
function renderDockApps() {
  const plain = text => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), query = plain($('dock-app-search').value.trim()), list = $('dock-app-list'), top = list.scrollTop;
  const inDock = new Set((dockView?.items || []).map(item => (item.path || '').toLowerCase()));
  const matches = (dockApps || []).filter(app => !query || plain(app.name).includes(query));
  $('dock-app-count').textContent = matches.length ? matches.length + (matches.length === 1 ? ' app' : ' apps') + (query ? ' con ese nombre' : ' en este equipo') : query ? 'No encontré apps con ese nombre: usa «Programa o archivo…».' : 'No encontré apps en el menú Inicio.';
  list.replaceChildren(...matches.map(app => {
    const added = inDock.has(app.path.toLowerCase());
    return pickCard({ name: app.name, icon: appIcon(app), tag: added ? '✓ En el dock' : 'Agregar', added, className: 'dock-app', action: async () => { const result = await dockDo(api.dockAddApps([app.path])); if (result?.added) { $('dock-message').textContent = '«' + app.name + '» quedó en el dock.'; renderDockApps(); } } });
  })); list.scrollTop = top;
  void loadDockIcons();
}
// ---- Burbujas del menú de la barra flotante ----
let bubbleView = { tools: [], hidden: [] };
async function openBubbles() { closeMenu(); $('bubbles-message').textContent = ''; try { bubbleView = await api.bubblesState(); } catch (error) { $('bubbles-message').textContent = cleanError(error); } renderBubbles(); if (!$('bubbles-dialog').open) $('bubbles-dialog').showModal(); }
async function saveBubbles(tools, message = '') {
  // Las ocultas por TI no se muestran, pero no se pierden.
  const kept = bubbleView.tools.filter(id => bubbleView.hidden.includes(id));
  try { bubbleView = await api.bubblesSave([...tools, ...kept]); $('bubbles-message').textContent = message; } catch (error) { $('bubbles-message').textContent = cleanError(error); }
  renderBubbles();
}
function bubbleIcon(item) { const box = document.createElement('span'); box.className = 'pick-icon bubble-icon'; box.setAttribute('aria-hidden', 'true'); box.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + item.icon + '</svg>'; return box; }
function renderBubbles() {
  const visible = LumaBubbles.CATALOG.filter(item => !bubbleView.hidden.includes(item.id)), mine = bubbleView.tools.map(id => visible.find(item => item.id === id)).filter(Boolean), ids = mine.map(item => item.id), rest = visible.filter(item => !ids.includes(item.id));
  const active = document.activeElement?.dataset?.key; $('bubbles-count').textContent = '(' + mine.length + ' de ' + visible.length + ')';
  $('bubbles-list').replaceChildren(...mine.map((item, index) => {
    const row = document.createElement('li'), name = document.createElement('b'), tools = document.createElement('span'); row.className = 'dock-row'; row.dataset.id = item.id; name.className = 'pick-name'; name.textContent = item.name; tools.className = 'dock-row-tools';
    const button = (label, title, disabled, next, message) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'icon-button'; b.dataset.key = title + item.id; b.textContent = label; b.title = title; b.setAttribute('aria-label', title + ': ' + item.name); b.disabled = disabled; b.onclick = () => saveBubbles(next(), message); tools.append(b); };
    const moved = to => { const list = [...ids]; list.splice(index, 1); list.splice(to, 0, item.id); return list; };
    button('↑', 'Subir', index === 0, () => moved(index - 1)); button('↓', 'Bajar', index === mine.length - 1, () => moved(index + 1)); button('✕', 'Quitar', mine.length === 1, () => ids.filter(id => id !== item.id), '«' + item.name + '» ya no está en tu menú.');
    row.append(bubbleIcon(item), name, tools); return row;
  }));
  $('bubbles-more').hidden = !rest.length;
  $('bubbles-rest').replaceChildren(...rest.map(item => pickCard({ name: item.name, icon: bubbleIcon(item), tag: 'Agregar', action: () => saveBubbles([...ids, item.id], '«' + item.name + '» quedó en tu menú.') })));
  if (active) document.querySelector('#bubbles-list [data-key="' + active + '"]:not(:disabled)')?.focus();
}
$('bubbles-reset').onclick = () => saveBubbles(LumaBubbles.DEFAULT.filter(id => !bubbleView.hidden.includes(id)), 'Volvieron las burbujas de siempre.');
$('bubbles-dialog-close').onclick = () => $('bubbles-dialog').close();
$('bubbles-dialog').addEventListener('click', event => { if (event.target === $('bubbles-dialog')) $('bubbles-dialog').close(); });
$('menu-bubbles').onclick = () => void openBubbles();
$('nav-bubbles').onclick = () => { closeNav(); void openBubbles(); };
$('dock-app-search').oninput = renderDockApps;
// Accesos directos del menú principal.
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
$('settings-cancel').onclick = () => { if (formInDialog()) closeConnectionDialog(); else leaveSettings(); };
$('settings-form').onsubmit = async event => {
  event.preventDefault();
  try {
    const fromDialog = formInDialog();
    configuration = await api.saveConfiguration({ role: document.querySelector('input[name="role"]:checked').value, receiverHost: $('receiver-ip').value.trim(), quality: $('quality').value, autoStartReceiver: $('auto-start').checked });
    // Desde el selector: si el equipo sigue como emisor, se queda en el selector.
    if (fromDialog) { closeConnectionDialog(); if (!configuration.isReceiver) { status('Conexión guardada. Elige qué transmitir.'); return; } }
    if (!fromDialog && !configuration.isReceiver && settingsFrom !== 'home') { leaveSettings(); status('Configuración guardada.'); return; }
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
  const last = info?.lookup || info?.last;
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
    const time = last.updatedAt ? new Date(last.updatedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    $('weather-now-meta').textContent = [time && 'Actualizado a las ' + time, last.note].filter(Boolean).join(' · ');
  } else {
    $('weather-now-place').textContent = info ? 'No se pudo obtener el clima' : 'Buscando tu ubicación…';
    $('weather-now-temp').textContent = '--'; $('weather-now-text').textContent = '';
    $('weather-now-meta').textContent = info ? 'Revisa la conexión a internet o busca tu comuna abajo.' : '';
  }
  $('weather-now').classList.toggle('is-loading', !info);
  // Lo buscado es solo una consulta: la barra y LumaCast siguen con tu ubicación, que se actualiza sola.
  const lookup = info?.lookup;
  $('weather-place-label').firstChild.textContent = lookup ? 'Consultando: ' : 'Ubicación: ';
  $('weather-place-mode').textContent = lookup ? [lookup.city, lookup.country].filter(Boolean).join(', ') : 'automática (se actualiza sola)';
  $('weather-place-auto').hidden = !lookup;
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
  $('weather-key').value = ''; $('weather-search').value = ''; weatherSearchRun++; weatherPlaces = []; showWeatherResults([]);
  renderWeatherNow(null); renderWeatherSettings(null, '');
  weatherDialog.showModal();
  $('weather-dialog-close').focus();
  try { renderWeatherSettings(await api.weatherSettings()); } catch {}
  try { renderWeatherSettings(await api.weatherNow()); } catch (error) { renderWeatherNow({ last: null }); $('weather-now-meta').textContent = cleanError(error); }
}
async function chooseWeatherPlace(place) {
  weatherSearchRun++; weatherPlaces = []; showWeatherResults([]); $('weather-search').value = '';
  renderWeatherNow(null);
  try { renderWeatherSettings(await api.setWeatherPlace(place)); } catch (error) { renderWeatherNow({ last: null }); $('weather-now-meta').textContent = cleanError(error); }
}
// Búsqueda mientras se escribe: espera una pausa corta al tipear y muestra las coincidencias;
// se elige con clic, o con ↑/↓ y Enter (Enter solo elige la primera).
let weatherSearchTimer = 0, weatherSearchRun = 0, weatherPlaces = [], weatherActive = -1;
const weatherNote = text => Object.assign(document.createElement('li'), { className: 'weather-results-empty', textContent: text });
function showWeatherResults(items) {
  const list = $('weather-results');
  list.replaceChildren(...items); list.hidden = !items.length;
  $('weather-search').setAttribute('aria-expanded', String(!list.hidden));
}
function markWeatherResult(index) {
  const buttons = [...$('weather-results').querySelectorAll('.weather-result')];
  weatherActive = buttons.length ? (index + buttons.length) % buttons.length : -1;
  buttons.forEach((button, i) => { button.classList.toggle('is-active', i === weatherActive); button.setAttribute('aria-selected', String(i === weatherActive)); });
  if (weatherActive >= 0) { buttons[weatherActive].scrollIntoView({ block: 'nearest' }); $('weather-search').setAttribute('aria-activedescendant', buttons[weatherActive].id); }
  else $('weather-search').removeAttribute('aria-activedescendant');
}
function highlightMatch(text, query) {
  const fold = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const at = fold(text).indexOf(fold(query)), fragment = document.createDocumentFragment();
  if (at < 0 || !query) { fragment.append(text); return fragment; }
  const mark = document.createElement('mark'); mark.textContent = text.slice(at, at + query.length);
  fragment.append(text.slice(0, at), mark, text.slice(at + query.length)); return fragment;
}
async function searchWeather(query) {
  const run = ++weatherSearchRun;
  showWeatherResults([weatherNote('Buscando…')]);
  try {
    const places = await api.searchWeatherPlaces(query);
    if (run !== weatherSearchRun) return; // llegó una búsqueda más nueva
    weatherPlaces = places; weatherActive = -1;
    showWeatherResults(places.length ? places.map((place, index) => {
      const item = document.createElement('li'), button = document.createElement('button');
      button.type = 'button'; button.className = 'weather-result'; button.id = 'weather-result-' + index; button.setAttribute('role', 'option'); button.tabIndex = -1;
      const name = document.createElement('b'); name.append(highlightMatch(place.name, query));
      const where = document.createElement('span'); where.textContent = [place.region, place.country].filter(Boolean).join(', ');
      button.append(name, where);
      button.onmousedown = event => event.preventDefault(); // el texto no pierde el foco
      button.onclick = () => { void chooseWeatherPlace(place); };
      item.append(button); return item;
    }) : [weatherNote('Sin coincidencias. Prueba con otro nombre.')]);
  } catch (error) { if (run === weatherSearchRun) showWeatherResults([weatherNote(cleanError(error))]); }
}
$('weather-search').oninput = () => {
  clearTimeout(weatherSearchTimer);
  const query = $('weather-search').value.trim();
  if (query.length < 2) { weatherSearchRun++; weatherPlaces = []; showWeatherResults([]); return; }
  weatherSearchTimer = setTimeout(() => { void searchWeather(query); }, 250);
};
$('weather-search').onkeydown = event => {
  const list = $('weather-results');
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !list.hidden && weatherPlaces.length) {
    event.preventDefault(); markWeatherResult(weatherActive + (event.key === 'ArrowDown' ? 1 : -1));
  } else if (event.key === 'Escape' && !list.hidden) {
    event.preventDefault(); event.stopPropagation(); showWeatherResults([]);
  }
};
$('weather-search-form').onsubmit = event => {
  event.preventDefault();
  const place = weatherPlaces[Math.max(0, weatherActive)];
  if (place && !$('weather-results').hidden) void chooseWeatherPlace(place);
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
// Página que abre cada opción del menú. Los submódulos viven dentro de «Arregla todo».
const NAV_PAGES = { home: 'home', 'choose-send': 'picker', 'home-remote': 'remote', 'home-internet': 'internet', 'home-fixall': 'fixall', 'home-diag': 'diag', 'home-osupdates': 'osupdates', 'home-drivers': 'drivers', 'home-tpm': 'tpm', 'home-sap': 'sap', 'home-voice': 'voice', 'home-record': 'record', 'home-vpn': 'vpn' };
const SUBMODULES = ['diag', 'osupdates', 'drivers', 'tpm', 'sap'];
function paintNavCurrent() { for (const item of navDrawer.querySelectorAll('[data-go]')) item.classList.toggle('is-current', NAV_PAGES[item.dataset.go] === currentPage); }
function setNavFix(open) { open ||= document.body.classList.contains('subs-loose'); $('nav-fix').hidden = !open; $('nav-fix-toggle').setAttribute('aria-expanded', String(open)); $('nav-fix-toggle').setAttribute('aria-label', (open ? 'Ocultar' : 'Mostrar') + ' las herramientas de Arregla todo'); }
$('nav-fix-toggle').onclick = () => { setNavFix($('nav-fix').hidden); if (!$('nav-fix').hidden) $('nav-fix').lastElementChild.scrollIntoView({ block: 'nearest' }); };
// «Volver» de un submódulo: a Arregla todo, o al inicio si TI ocultó Arregla todo.
function backToFix() { if (busy) return; if (window.LumaFeatures && !LumaFeatures.allows('fixall')) void initialize(); else void openRepairs('fixall'); }
// Menú escondido: queda una franja con los iconos. Al pasar el mouse solo muestra el nombre; con un clic abre
// el módulo, o la lista de submódulos si los tiene (el título de la lista abre el módulo).
const railTip = $('rail-tip'); let railTimer = null, railPinned = false;
function closeRailTip() { clearTimeout(railTimer); railPinned = false; railTip.hidden = true; for (const button of $('nav-rail').children) { button.removeAttribute('data-open'); if (button.hasAttribute('aria-expanded')) button.setAttribute('aria-expanded', 'false'); } }
const railSubs = item => item.dataset.go === 'home-fixall' ? [...$('nav-fix').children].filter(sub => !sub.classList.contains('feature-off')) : [];
function openRailTip(button, item, pinned = false) {
  if (railPinned && !pinned) return;
  clearTimeout(railTimer); const subs = pinned ? railSubs(item) : []; railPinned = pinned; button.toggleAttribute('data-open', pinned);
  const name = button.getAttribute('aria-label'), title = el('button', subs.length ? 'rail-title' : 'rail-name', name); title.type = 'button';
  if (subs.length) { title.append(el('small', '', 'Abrir →')); title.onclick = () => { closeRailTip(); item.click(); }; button.setAttribute('aria-expanded', 'true'); }
  // El nombre hace lo mismo que su icono.
  else { title.tabIndex = -1; title.onclick = () => button.click(); }
  railTip.replaceChildren(title); railTip.classList.toggle('has-subs', !!subs.length);
  for (const sub of subs) { const go = el('button', NAV_PAGES[sub.dataset.go] === currentPage ? 'is-current' : ''); go.type = 'button'; go.append(sub.querySelector('svg').cloneNode(true), el('span', '', sub.querySelector('.nav-text>span').textContent)); go.onclick = () => { closeRailTip(); sub.click(); }; railTip.append(go); }
  railTip.hidden = false; const box = button.getBoundingClientRect(), height = railTip.offsetHeight, top = subs.length ? box.top : box.top + (box.height - height) / 2;
  railTip.style.setProperty('top', Math.max(44, Math.min(top, innerHeight - height - 8)) + 'px'); railTip.style.setProperty('left', box.right + 'px');
}
const leaveRail = () => { if (railPinned) return; clearTimeout(railTimer); railTimer = setTimeout(closeRailTip, 160); };
railTip.onmouseenter = () => clearTimeout(railTimer); railTip.onmouseleave = leaveRail;
addEventListener('keydown', event => { if (event.key === 'Escape' && !railTip.hidden) { const back = railPinned && railTip.contains(document.activeElement) && $('nav-rail').querySelector('[aria-expanded]'); closeRailTip(); back?.focus(); closeRailTip(); } });
document.addEventListener('pointerdown', event => { if (railPinned && !event.target.closest('#rail-tip, #nav-rail')) closeRailTip(); });
function paintRail() {
  const page = SUBMODULES.includes(currentPage) && $('nav-fix-row').querySelector('.feature-off') === null ? 'fixall' : currentPage;
  const items = [...navDrawer.querySelectorAll('.nav-scroll .nav-item:not(.nav-lab-item)')].filter(item => !item.classList.contains('feature-off') && (!item.classList.contains('nav-sub-item') || $('nav-fix-row').querySelector('.feature-off')));
  $('nav-rail').replaceChildren(...items.map(item => {
    const button = el('button', 'rail-item'), lab = item.id === 'nav-lab-toggle', name = item.querySelector('.nav-text>span').firstChild.textContent.trim(); button.type = 'button'; button.dataset.rail = item.dataset.go || 'lab';
    button.setAttribute('aria-label', name); button.append(item.querySelector('svg').cloneNode(true)); if (lab ? currentPage === 'lab' : NAV_PAGES[item.dataset.go] === page) button.setAttribute('aria-current', 'page');
    button.onmouseenter = button.onfocus = () => openRailTip(button, item); button.onmouseleave = leaveRail; button.onblur = leaveRail;
    if (railSubs(item).length) button.setAttribute('aria-expanded', 'false');
    button.onclick = () => {
      const again = railPinned && button.getAttribute('aria-expanded') === 'true'; closeRailTip();
      if (railSubs(item).length) { if (!again) { openRailTip(button, item, true); railTip.querySelector('button').focus(); } }
      else if (lab) openLab(); else item.click();
    };
    return button;
  }));
}
function openNav() {
  closeRailTip();
  // Bajo el encabezado: el botón ☰ queda a la vista y sirve para esconderlo.
  const top = document.querySelector('header').getBoundingClientRect().bottom + 'px'; navDrawer.style.setProperty('top', top); $('nav-backdrop').style.setProperty('top', top);
  $('nav-toggle').setAttribute('aria-label', 'Esconder el menú de herramientas');
  navDrawer.hidden = false; $('nav-backdrop').hidden = false;
  $('nav-toggle').setAttribute('aria-expanded', 'true');
  paintNavCurrent();
  setNavFix(SUBMODULES.includes(currentPage) || currentPage === 'fixall');
  for (const item of navDrawer.querySelectorAll('[data-lab]')) item.classList.toggle('is-current', currentPage === 'lab' && labTool === item.dataset.lab);
  if (currentPage === 'lab') setNavLab(true);
  $('nav-lab-toggle').classList.toggle('is-current', currentPage === 'lab' && !labTool);
  requestAnimationFrame(() => navDrawer.classList.add('is-open'));
  navDrawer.querySelector('.nav-item').focus();
  if (!$('nav-fix').hidden) $('nav-fix').lastElementChild.scrollIntoView({ block: 'nearest' });
}
function closeNav(returnFocus = false) {
  const navDrawer = $('nav-drawer');
  if (navDrawer.hidden) return;
  navDrawer.classList.remove('is-open'); $('nav-backdrop').hidden = true;
  $('nav-toggle').setAttribute('aria-expanded', 'false'); $('nav-toggle').setAttribute('aria-label', 'Abrir el menú de herramientas');
  setTimeout(() => { if (!navDrawer.classList.contains('is-open')) navDrawer.hidden = true; }, 220);
  if (returnFocus) $('nav-toggle').focus();
}
$('nav-toggle').onclick = () => (navDrawer.classList.contains('is-open') ? closeNav() : openNav());
$('nav-backdrop').onclick = () => closeNav();
addEventListener('features-applied', () => paintRail());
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
// Al desplegar «En desarrollo», la lista de herramientas se desplaza hasta mostrarlo (las
// preferencias quedan fijas abajo).
$('nav-lab-toggle').onclick = () => {
  const open = $('nav-lab').hidden; setNavLab(open);
  if (open) requestAnimationFrame(() => {
    const scroll = $('nav-scroll'), toggle = $('nav-lab-toggle');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroll.scrollTo({ top: Math.min(toggle.offsetTop - 8, scroll.scrollHeight - scroll.clientHeight), behavior: reduce ? 'auto' : 'smooth' });
  });
};
// Tuerca: configuración de la sección actual o, si no tiene, el menú general (ver GEAR_PAGES).
$('page-settings').onclick = event => {
  // Equipo limitado por TI: la tuerca abre directo Funciones visibles.
  if (LumaFeatures.locked) { closeMenu(); void LumaFeatures.open(); return; }
  if (gearOpensMenu()) { if (settingsMenu.hidden) openMenu(event.detail === 0); else closeMenu(); }
  else GEAR_PAGES[currentPage]();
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
  } else if (currentPage === 'osupdates') {
    $('page-help-eyebrow').textContent = 'AYUDA · ACTUALIZAR WINDOWS'; $('page-help-title').textContent = 'Actualizar Windows';
    body.append(helpParagraph('Busca, descarga e instala las actualizaciones de Windows desde LumaCast, en segundo plano y sin abrir Windows Update.'),
      helpParagraph('«Actualizaciones» son las normales (de seguridad y calidad): se instalan solas una vez al mes, en la segunda semana. «Opcionales» son controladores, versiones preliminares y nuevas versiones de Windows: solo se instalan si las eliges.'),
      helpParagraph('Si Windows Update estaba desactivado o en pausa, LumaCast lo vuelve a activar. Nunca reinicia el equipo sin avisar: cuando haga falta, verás «Reinicia el equipo para terminar».'));
  } else if (currentPage === 'fixall') {
    $('page-help-eyebrow').textContent = 'AYUDA · ARREGLA TODO'; $('page-help-title').textContent = 'Arregla todo';
    body.append(helpParagraph('Reúne las herramientas para revisar y reparar este PC: Diagnóstico, Actualizar Windows, Controladores, TPM y SAP. En «Opciones avanzadas» están las reparaciones directas.'),
      helpParagraph('Las reparaciones resuelven los problemas más comunes de Windows 10 y 11 con las herramientas oficiales de Microsoft, en segundo plano y sin ventanas.'),
      helpParagraph('«Arreglar todo» crea un punto de restauración y ejecuta todas las reparaciones en orden; también puedes marcar solo las que necesites. «Archivos de Windows» es la más larga (15 a 40 minutos) y descarga lo necesario de Windows Update.'),
      helpParagraph('No cambia políticas de TI ni borra tus documentos. Si una reparación pide reiniciar, verás «Reinicia el equipo para terminar»; nunca reinicia sin avisar.'));
  } else if (currentPage === 'drivers') {
    $('page-help-eyebrow').textContent = 'AYUDA · CONTROLADORES'; $('page-help-title').textContent = 'Controladores';
    body.append(helpParagraph('Muestra los dispositivos del equipo con su controlador. «Buscar controlador» busca en el Catálogo de Microsoft Update con la Id de hardware más específica del dispositivo (fabricante, modelo y equipo) y muestra las versiones disponibles comparadas con la tuya.'),
      helpParagraph('Al instalar, LumaCast descarga el paquete oficial, comprueba su huella y la firma de Microsoft, lo descomprime e instala la carpeta completa con sus subcarpetas, sin ventanas. Antes crea un punto de restauración.'),
      helpParagraph('Tarjeta de video NVIDIA: «Actualizar con NVIDIA» instala el último controlador Game Ready oficial, como NVIDIA App. «Desde el Catálogo de Microsoft» muestra las versiones del fabricante del equipo.'));
  } else if (currentPage === 'diag') {
    $('page-help-eyebrow').textContent = 'AYUDA · DIAGNÓSTICO DEL PC'; $('page-help-title').textContent = 'Diagnóstico del PC';
    body.append(helpParagraph('Revisa el equipo completo como lo haría TI: sistema, procesador y temperatura, RAM, discos (salud, desgaste, espacio y errores), tarjeta de video, batería, red e internet, sonido, dispositivos con error, estabilidad (pantallazos azules, apagados y cierres de programas), seguridad y software.'),
      helpParagraph('«Test completo» además mide el rendimiento con la herramienta de Windows (procesador, memoria, disco y gráficos), revisa el sistema de archivos del disco C: y los componentes de Windows. Conviene hacerlo con el cargador conectado.'),
      helpParagraph('Cada problema trae su solución: reparar con Arregla todo, buscar controladores, revisar el TPM o actualizar Windows. El diagnóstico solo lee: no cambia nada.'));
  } else if (currentPage === 'tpm') {
    $('page-help-eyebrow').textContent = 'AYUDA · TPM'; $('page-help-title').textContent = 'TPM';
    body.append(helpParagraph('El TPM es el chip de seguridad del equipo: lo usan Windows Hello (PIN y huella), BitLocker, Office, Teams y el inicio de sesión de la empresa.'),
      helpParagraph('LumaCast revisa su estado, el dispositivo, la tarea de mantenimiento de Windows y los errores recientes, y explica cada problema. Lo que se puede arreglar desde Windows se arregla con «Arreglar ahora»; lo que depende de la BIOS o del fabricante se explica paso a paso.'),
      helpParagraph('«Historial reciente» muestra los fallos de los últimos 60 días, aunque el TPM ahora funcione. Si se repiten o la verificación falla, LumaCast te avisa antes de que lo haga un juego. No puede saltarse lo que exige un juego: deja el equipo cumpliendo con lo que pide.'),
      helpParagraph('Para que no vuelva a pasar, LumaCast revisa el TPM todos los días y lo prepara de nuevo si Windows lo deja sin preparar. Nunca borra (limpia) el TPM, porque eso puede bloquear BitLocker y las cuentas.'));
  } else if (currentPage === 'remote') {
    $('page-help-eyebrow').textContent = 'AYUDA · CONEXIÓN REMOTA'; $('page-help-title').textContent = 'Conexión remota';
    body.append(helpParagraph('Quien necesita ayuda entrega la ID de su equipo. Quien ayuda la pega en «Pega la ID que te dieron» y presiona Conectar. Nadie entra sin que la otra persona acepte.'),
      helpParagraph('La imagen va directo entre los dos equipos y cifrada. Si una red lo bloquea, LumaCast usa sola un paso de respaldo por internet; si se corta, vuelve sola.'),
      helpParagraph('Puedes ir a otras herramientas sin cortar la sesión. Al cerrar LumaCast con la X, la sesión termina.'));
  } else if (currentPage === 'voice') {
    $('page-help-eyebrow').textContent = 'AYUDA · TRANSCRIPCIÓN'; $('page-help-title').textContent = 'Transcripción de reuniones';
    body.append(helpParagraph('«Mi voz y la sala» usa el micrófono; sirve para reuniones presenciales. «Audio del PC» escucha lo que suena en este equipo: úsalo con Teams, Meet o Zoom para tener también a los demás. Con los dos, el texto separa «Yo» de «Reunión».'),
      helpParagraph('El reconocimiento de voz (TinyASR) corre en este equipo, sin internet. El audio no se guarda; el texto se guarda solo cada pocos segundos y queda en la lista «Guardadas en este equipo».'),
      helpParagraph('«Resumir con IA» es opcional y es lo único que sale del equipo: envía el texto a la IA de LumaCast. No lo uses con reuniones confidenciales.'));
  } else if (currentPage === 'sap') {
    $('page-help-eyebrow').textContent = 'AYUDA · SAP'; $('page-help-title').textContent = 'SAP Business One';
    body.append(helpParagraph('«Revisar» prueba la carpeta del servidor (b1_shr) y las que agregues, busca por qué falla y ofrece el arreglo. Libros Legales y los anexos dependen de ellas.'),
      helpParagraph('Con «Vigilar», LumaCast usa la carpeta cada 4 minutos para que Windows no la suelte, la reconecta si se corta y anota la causa. Si la clave es rechazada, espera por ti y no insiste, para no bloquear la cuenta.'),
      helpParagraph('La clave se escribe en el cuadro de Windows y la guarda Windows. LumaCast nunca la ve.'));
  } else if (currentPage === 'internet') {
    $('page-help-eyebrow').textContent = 'AYUDA · INTERNET Y CONEXIONES'; $('page-help-title').textContent = 'Internet y conexiones';
    body.append(helpParagraph('«Iniciar» mide el ping, la descarga y la subida, como Speedtest, con dos servidores en Santiago a la vez. Tarda unos 20 segundos y usa datos según tu velocidad: cerca de 1 GB con 500 Mbps. No lo repitas mucho con internet del celular.'),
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
    $('inet-ping').textContent = result.ping ?? '—'; $('inet-jitter').textContent = `Variación ${result.jitter ?? '—'} ms`;
    $('inet-down').textContent = fixed(result.download); $('inet-down-mb').textContent = fixed(result.download / 8) + ' MB/s';
    $('inet-up').textContent = fixed(result.upload); $('inet-up-mb').textContent = result.upload === null ? 'Sin medir' : fixed(result.upload / 8) + ' MB/s';
    $('inet-server').textContent = result.server;
    setGauge('done', fixed(result.download), 'Mbps ↓', gaugeFill(result.download));
    const time = new Date(result.at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false });
    $('inet-test-state').textContent = `Medido a las ${time}${result.upload === null ? '. La subida no se pudo medir: el servidor de prueba limitó las mediciones; inténtalo en una hora' : ''}${lastNetwork?.kind === 'wifi' ? ' por Wi-Fi: por cable suele ser más rápido.' : '.'}`;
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
// Captura de pantalla (también con AltGr + S): LumaCast se aparta y vuelve al cerrar la captura.
$('home-capture').onclick = () => {
  const line = $('home-capture').querySelector('p'), usual = 'AltGr + S: zona, círculo, libre o pantalla completa';
  void api.captureStart().catch(error => { line.textContent = cleanError(error); setTimeout(() => { line.textContent = usual; }, 6000); });
};
$('internet-back').onclick = () => { if (!busy) void initialize(); };
$('picker-back').onclick = () => $('cancel-picker').click();
$('settings-back').onclick = () => $('settings-cancel').click();
// Actualizar Windows: estado del servicio «LumaCast Actualizaciones» y actualizaciones de Windows.
let osuState = null, osuRestartArmed = false;
const osuSelected = new Set();
const OSU_STATES = { available: '', queued: 'En cola', downloading: 'Descargando', downloaded: 'Descargada', installing: 'Instalando', installed: 'Instalada', reboot: 'Instalada · reinicio pendiente', failed: 'No se pudo instalar' };
const osuDate = value => {
  if (!value) return 'Nunca';
  const date = new Date(value); if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const osuDay = value => {
  if (!value) return '—';
  const [y, m, d] = String(value).split('-').map(Number); const date = new Date(y, m - 1, d);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return date <= today ? 'Hoy (en la próxima revisión)' : date.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
};
const osuSize = bytes => (!bytes ? '' : bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(bytes / 1e6)) + ' MB');
function osuRow(update, selectable, busy) {
  const item = document.createElement('li'); item.className = 'osu-item'; item.dataset.state = update.state;
  if (selectable) {
    const box = document.createElement('input'); box.type = 'checkbox'; box.checked = osuSelected.has(update.id);
    box.disabled = busy || ['installed', 'reboot'].includes(update.state); box.setAttribute('aria-label', 'Elegir ' + update.title);
    box.onchange = () => { if (box.checked) osuSelected.add(update.id); else osuSelected.delete(update.id); $('osu-install-optional').disabled = !osuSelected.size || !!osuState?.status?.busy; };
    item.append(box);
  }
  const text = document.createElement('div'); text.className = 'osu-item-text';
  const title = document.createElement('b'); title.textContent = update.title;
  const meta = document.createElement('small');
  meta.textContent = [update.kb, osuSize(update.size), update.kind === 'version' ? 'Nueva versión de Windows' : update.driver ? 'Controlador' : update.kind === 'optional' ? 'Opcional' : '', update.mayReboot ? 'Puede pedir reinicio' : ''].filter(Boolean).join(' · ');
  text.append(title, meta); item.append(text);
  const label = OSU_STATES[update.state] ?? '';
  if (label) {
    const chip = document.createElement('span'); chip.className = 'osu-chip';
    chip.textContent = ['downloading', 'installing'].includes(update.state) ? `${label} ${update.percent || 0}%` : label;
    item.append(chip);
  }
  return item;
}
function renderOsUpdates(state) {
  if (!state) return;
  osuState = state;
  const status = state.status, service = state.service || {};
  const ready = state.supported && service.installed && !service.outdated && state.available;
  $('osu-setup').hidden = !state.supported || ready;
  $('osu-setup-text').textContent = !state.supported ? '' : service.outdated ? 'Hay una versión nueva del servicio de actualizaciones de LumaCast. Actualízalo para seguir; Windows pedirá permiso de administrador una vez.'
    : service.installed && !state.available ? 'El servicio de actualizaciones está instalado pero no responde. Actívalo de nuevo; Windows pedirá permiso de administrador una vez.'
    : 'LumaCast necesita su servicio de actualizaciones para buscar e instalar las actualizaciones de Windows en segundo plano. Windows pedirá permiso de administrador una sola vez.';
  $('osu-activate').textContent = service.outdated ? 'Actualizar servicio' : 'Activar';
  const busy = !!status?.busy, phase = status?.phase || 'idle';
  const updates = Array.isArray(status?.updates) ? status.updates : [];
  const normal = updates.filter(update => update.kind === 'normal'), optional = updates.filter(update => update.kind !== 'normal');
  const normalPending = normal.filter(update => !['installed', 'reboot'].includes(update.state));
  $('osu-windows').textContent = status?.windows || 'Windows';
  $('osu-headline').textContent = !state.supported ? 'Solo disponible en Windows'
    : !ready ? 'Servicio de actualizaciones sin activar'
    : phase === 'searching' ? 'Buscando actualizaciones…' : phase === 'downloading' ? 'Descargando actualizaciones…' : phase === 'installing' ? 'Instalando actualizaciones…'
    : phase === 'error' ? 'No se pudo completar'
    : status.rebootRequired ? 'Reinicio pendiente'
    : !status.lastCheck ? 'Busca las actualizaciones de Windows'
    : normalPending.length ? `${normalPending.length} ${normalPending.length === 1 ? 'actualización disponible' : 'actualizaciones disponibles'}`
    : 'Windows está al día';
  $('osu-icon').dataset.state = phase === 'error' ? 'error' : busy ? 'busy' : status?.rebootRequired ? 'reboot' : ready && status?.lastCheck && !normalPending.length ? 'ok' : 'idle';
  $('osu-message').textContent = ready ? (status.message || '') : '';
  $('osu-search').disabled = !ready || busy;
  $('osu-install').hidden = !ready || busy || !normalPending.length;
  $('osu-install').textContent = normalPending.length === 1 ? 'Instalar' : `Instalar ${normalPending.length}`;
  const active = busy && (phase === 'downloading' || phase === 'installing');
  $('osu-progress').hidden = !active;
  if (active) {
    $('osu-bar-fill').style.setProperty('width', Math.max(2, Math.min(100, status.progress || 0)) + '%');
    $('osu-percent').textContent = (status.progress || 0) + '%'; $('osu-current').textContent = status.current || '';
  }
  $('osu-last-check').textContent = osuDate(status?.lastCheck);
  $('osu-last-install').textContent = osuDate(status?.lastInstall);
  $('osu-next').textContent = ready ? osuDay(status.nextAuto) : '—';
  $('osu-reboot').hidden = !status?.rebootRequired;
  const repaired = Array.isArray(status?.repaired) ? status.repaired : [];
  $('osu-repaired').hidden = !repaired.length;
  $('osu-repaired').replaceChildren(...repaired.map(text => Object.assign(document.createElement('li'), { textContent: text })));
  for (const id of [...osuSelected]) if (!optional.some(update => update.id === id)) osuSelected.delete(id);
  $('osu-group-normal').hidden = !normal.length; $('osu-count-normal').textContent = normal.length;
  $('osu-list-normal').replaceChildren(...normal.map(update => osuRow(update, false, busy)));
  $('osu-group-optional').hidden = !optional.length; $('osu-count-optional').textContent = optional.length;
  $('osu-list-optional').replaceChildren(...optional.map(update => osuRow(update, true, busy)));
  $('osu-install-optional').disabled = busy || !osuSelected.size;
}
async function openOsUpdates() {
  if (busy) return;
  show('osupdates'); status('Actualizar Windows.');
  $('osu-headline').textContent = 'Revisando…'; $('osu-back').focus();
  osuRestartArmed = false; $('osu-restart').textContent = 'Reiniciar ahora';
  try { renderOsUpdates(await api.osUpdatesState()); } catch (error) { $('osu-message').textContent = cleanError(error); }
}
const osuCommand = async action => { try { await action(); } catch (error) { $('osu-message').textContent = cleanError(error); } };
$('home-osupdates').onclick = () => { void openOsUpdates(); };
$('osu-back').onclick = backToFix;
$('osu-search').onclick = () => osuCommand(() => api.osUpdatesSearch());
$('osu-install').onclick = () => osuCommand(() => api.osUpdatesInstall([]));
$('osu-install-optional').onclick = () => osuCommand(() => api.osUpdatesInstall([...osuSelected]));
$('osu-activate').onclick = () => osuCommand(async () => {
  $('osu-activate').disabled = true; $('osu-setup-text').textContent = 'Activando… acepta el permiso de administrador de Windows.';
  try { renderOsUpdates(await api.osUpdatesActivate()); } finally { $('osu-activate').disabled = false; }
});
// Reiniciar: primer clic pide confirmar; el segundo reinicia en 30 s (Windows avisa).
$('osu-restart').onclick = () => osuCommand(async () => {
  if (!osuRestartArmed) { osuRestartArmed = true; $('osu-restart').textContent = 'Confirmar: reiniciar en 30 s'; return; }
  await api.osUpdatesRestart(); $('osu-restart').disabled = true; $('osu-restart').textContent = 'Reiniciando en 30 s…';
});
// ---- Arregla todo y TPM (servicio LumaCast Actualizaciones) ----
let repairsView = null, fixSelected = new Set(), fixWasBusy = false, fixRestartArmed = false, tpmQueue = [], tpmHelloArmed = false, tpmScanned = false;
const serviceReady = state => !!(state?.supported && state.service?.installed && !state.service.outdated && state.available);
const FIX_STATES = { pending: 'En espera', running: 'Reparando', done: 'Listo', skipped: 'Omitido', failed: 'No se pudo' };
function setupText(state) {
  return state?.service?.outdated ? 'Hay una versión nueva del servicio de LumaCast con estas reparaciones. Actualízalo; Windows pedirá permiso de administrador una vez.'
    : state?.service?.installed && !state.available ? 'El servicio de LumaCast está instalado pero no responde. Actívalo de nuevo; Windows pedirá permiso de administrador una vez.'
    : 'Las reparaciones las hace el servicio de LumaCast, en segundo plano y sin ventanas. Windows pedirá permiso de administrador una sola vez.';
}
function renderFix() {
  const state = repairsView || {}, ready = serviceReady(osuState), repair = state.repair || {}, busy = !!repair.busy;
  $('fix-setup').hidden = !osuState?.supported || ready;
  $('fix-setup-text').textContent = setupText(osuState);
  $('fix-activate').textContent = osuState?.service?.outdated ? 'Actualizar servicio' : 'Activar';
  const steps = Array.isArray(repair.steps) ? repair.steps : [];
  const running = steps.find(step => step.state === 'running');
  const failed = steps.filter(step => step.state === 'failed').length;
  $('fix-headline').textContent = !osuState?.supported ? 'Solo disponible en Windows' : !ready ? 'Servicio sin activar'
    : busy ? 'Reparando…' : steps.length ? (failed ? 'Reparación terminada con avisos' : 'Reparación terminada') : 'Elige qué reparar';
  $('fix-icon').dataset.state = busy ? 'busy' : failed ? 'error' : steps.length ? 'ok' : 'idle';
  if (busy || steps.length) $('fix-message').textContent = repair.message || '';
  $('fix-all').disabled = !ready || busy; $('fix-selected').disabled = !ready || busy || !fixSelected.size;
  $('fix-progress').hidden = !busy;
  if (busy && steps.length) {
    const total = Math.round(steps.reduce((sum, step) => sum + (['done', 'skipped', 'failed'].includes(step.state) ? 100 : Number(step.progress) || 0), 0) / steps.length);
    $('fix-bar-fill').style.setProperty('width', Math.max(2, total) + '%'); $('fix-percent').textContent = total + '%';
    $('fix-current').textContent = running ? running.title + '…' : '';
  }
  $('fix-reboot').hidden = !(repair.reboot && steps.length && !busy);
  const catalog = Array.isArray(state.catalog) ? state.catalog : [];
  if (busy && !fixWasBusy) $('fix-advanced').open = true; // la reparación en curso queda a la vista
  fixWasBusy = busy;
  $('fix-list').replaceChildren(...catalog.map(item => {
    const step = steps.find(entry => entry.id === item.id);
    const row = document.createElement('li'); const label = document.createElement('label'); label.className = 'fix-item'; label.dataset.state = step?.state || 'idle'; label.dataset.repair = item.id;
    const box = document.createElement('input'); box.type = 'checkbox'; box.checked = fixSelected.has(item.id); box.disabled = !ready || busy;
    box.onchange = () => { if (box.checked) fixSelected.add(item.id); else fixSelected.delete(item.id); renderFix(); };
    const text = document.createElement('span'); text.className = 'fix-item-text';
    const title = document.createElement('b'); title.textContent = item.title;
    const about = document.createElement('small'); about.textContent = item.text;
    const meta = document.createElement('small'); meta.textContent = 'Tarda ' + item.time + (item.reboot ? ' · Pide reiniciar' : '');
    text.append(title, about, meta);
    if (step?.detail) { const detail = document.createElement('small'); detail.className = 'fix-detail'; detail.textContent = step.detail; text.append(detail); }
    label.append(box, text);
    if (step && FIX_STATES[step.state]) { const chip = document.createElement('span'); chip.className = 'osu-chip'; chip.textContent = step.state === 'running' && step.progress ? FIX_STATES.running + ' ' + step.progress + '%' : FIX_STATES[step.state]; label.append(chip); }
    row.append(label); return row;
  }));
}
const TPM_MARK = { ok: 'Bien', warn: 'Aviso', error: 'Fallo' };
const tpmDate = time => new Date(time).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
let tpmBiosReady = false, tpmHistoryFailed = false;
function renderTpmHistory() {
  const history = repairsView?.tpmHistory;
  if (!history) { $('tpm-ready').replaceChildren(); $('tpm-ready-text').textContent = tpmHistoryFailed ? 'Windows no entregó el historial del TPM.' : 'Leyendo el historial de Windows…'; $('tpm-timeline').replaceChildren(el('li', 'is-empty', tpmHistoryFailed ? 'Sin datos.' : 'Leyendo…')); return; }
  const bad = history.readiness.filter(item => item.ok === false);
  $('tpm-ready-text').textContent = !bad.length ? 'Este equipo cumple con lo que suelen pedir los juegos que revisan el TPM.' : 'Hay ' + (bad.length === 1 ? 'un punto' : bad.length + ' puntos') + ' por revisar: ' + bad.map(item => item.label).join(', ') + '.';
  $('tpm-ready').replaceChildren(...history.readiness.map(item => { const box = el('div'); box.dataset.ok = String(item.ok); box.append(el('dt', '', item.label), el('dd', '', item.text)); return box; }));
  $('tpm-timeline').replaceChildren(...(history.timeline.length ? history.timeline.map(item => {
    const row = el('li'), text = el('div'); row.dataset.level = item.level; text.append(el('b', '', item.text + (item.count > 1 ? ` (${item.count} veces ese día)` : '')));
    if (item.restart) text.append(el('small', '', `El equipo se reinició ${item.restart} min después.`)); row.append(el('time', '', tpmDate(item.time)), text, el('span', 'osu-chip', TPM_MARK[item.level])); return row;
  }) : [el('li', 'is-empty', 'Windows no registró fallos del TPM en los últimos 60 días.')]));
}
const readTpmPast = async () => { try { const state = await api.tpmHistory(); tpmHistoryFailed = !state.tpmHistory; renderRepairs(state); } catch { tpmHistoryFailed = true; renderRepairs(); } };
function renderTpm() {
  renderTpmHistory();
  const tpm = repairsView?.tpm || null, ready = serviceReady(osuState), diagnosis = tpm?.diagnosis || null, busy = !!tpm?.busy || tpmQueue.length > 0;
  $('tpm-setup').hidden = !osuState?.supported || ready;
  $('tpm-activate').textContent = osuState?.service?.outdated ? 'Actualizar servicio' : 'Activar';
  $('tpm-headline').textContent = !osuState?.supported ? 'Solo disponible en Windows' : !ready ? 'Servicio sin activar' : busy ? (tpm?.message || 'Revisando el TPM…') : diagnosis ? diagnosis.title : 'Revisando…';
  $('tpm-name').textContent = diagnosis?.name || 'Módulo de plataforma segura';
  $('tpm-message').textContent = busy ? '' : diagnosis ? diagnosis.summary : (tpm?.message || '');
  $('tpm-icon').dataset.state = busy ? 'busy' : !diagnosis ? 'idle' : diagnosis.status === 'ok' ? 'ok' : diagnosis.status === 'warn' ? 'reboot' : 'error';
  $('tpm-scan').disabled = !ready || busy;
  $('tpm-fix').hidden = !ready || busy || !diagnosis?.fixes?.length;
  $('tpm-fix').textContent = diagnosis?.fixes?.length ? 'Arreglar ahora' : 'Arreglar';
  $('tpm-hello').disabled = !ready || busy;
  $('tpm-last-check').textContent = osuDate(tpm?.lastCheck);
  $('tpm-bitlocker').textContent = !diagnosis ? '—' : /^(On|1)$/i.test(diagnosis.bitlocker) ? 'Activo' : diagnosis.bitlocker ? 'Inactivo' : 'Sin datos';
  // Sin el servicio no hay diagnóstico completo, pero el historial igual muestra sus problemas.
  const problems = diagnosis?.problems || repairsView?.tpmHistory?.problems || [];
  $('tpm-problems').replaceChildren(...problems.map(problem => {
    const item = document.createElement('li'); item.className = 'tpm-problem'; item.dataset.level = problem.level; item.dataset.problem = problem.id;
    const title = document.createElement('b'); title.textContent = problem.title;
    const detail = document.createElement('p'); detail.textContent = problem.detail;
    item.append(title, detail);
    if (problem.fix) { const tag = document.createElement('span'); tag.className = 'tpm-tag'; tag.textContent = 'LumaCast lo arregla con «Arreglar ahora»'; item.append(tag); }
    if (problem.bios && !problem.fix) item.append(el('span', 'tpm-tag', 'Siguiente paso: «Buscar BIOS nueva»'));
    if (problem.steps?.length) { const list = document.createElement('ol'); for (const step of problem.steps) list.append(Object.assign(document.createElement('li'), { textContent: step })); item.append(list); }
    if (problem.events?.length) { const list = document.createElement('ol'); for (const event of problem.events) list.append(Object.assign(document.createElement('li'), { textContent: osuDate(event.time) + ' · ' + event.message })); item.append(list); }
    return item;
  }));
}
function renderRepairs(state) {
  if (state) repairsView = state;
  const tpm = repairsView?.tpm;
  // Arreglos del TPM en cola: al terminar uno, sigue el siguiente; luego una revisión final.
  if (tpm && !tpm.busy && tpmQueue.length) { const next = tpmQueue.shift(); void api.tpmFix(next).catch(error => { tpmQueue = []; $('tpm-message').textContent = cleanError(error); }); }
  if (currentPage === 'fixall') renderFix();
  if (currentPage === 'tpm') renderTpm();
}
async function openRepairs(page) {
  if (busy) return;
  show(page); status(page === 'tpm' ? 'TPM.' : 'Arregla todo.');
  $(page === 'tpm' ? 'tpm-back' : 'fix-back').focus();
  fixRestartArmed = false; $('fix-restart').textContent = 'Reiniciar ahora'; tpmHelloArmed = false; $('tpm-hello').textContent = 'Restablecer PIN';
  try { osuState = await api.osUpdatesState(); renderRepairs(await api.repairsState()); } catch (error) { $(page === 'tpm' ? 'tpm-message' : 'fix-message').textContent = cleanError(error); }
  // Al abrir TPM se revisa (una vez por apertura de la app, o si la última revisión es vieja).
  if (page === 'tpm') { tpmBiosReady = false; $('tpm-bios').textContent = 'Buscar BIOS nueva'; void readTpmPast(); }
  if (page === 'tpm' && serviceReady(osuState) && !repairsView?.tpm?.busy) {
    const last = Date.parse(repairsView?.tpm?.lastCheck || '');
    if (!tpmScanned || !repairsView?.tpm?.report || !(Date.now() - last < 10 * 60 * 1000)) { tpmScanned = true; void api.tpmScan().catch(() => {}); }
  }
}
const repairCommand = async (target, action) => { try { await action(); } catch (error) { $(target).textContent = cleanError(error); } };
$('home-fixall').onclick = () => { void openRepairs('fixall'); };
$('home-tpm').onclick = () => { void openRepairs('tpm'); };
$('fix-back').onclick = () => { if (!busy) void initialize(); };
$('tpm-back').onclick = backToFix;
$('fix-all').onclick = () => repairCommand('fix-message', () => api.repairsRun((repairsView?.catalog || []).map(item => item.id)));
$('fix-selected').onclick = () => repairCommand('fix-message', () => api.repairsRun([...fixSelected]));
for (const [button, text] of [['fix-activate', 'fix-setup-text'], ['tpm-activate', 'tpm-message']]) $(button).onclick = () => repairCommand(text, async () => {
  $(button).disabled = true; $(text).textContent = 'Activando… acepta el permiso de administrador de Windows.';
  try { osuState = await api.osUpdatesActivate(); renderRepairs(await api.repairsState()); } finally { $(button).disabled = false; }
});
$('fix-restart').onclick = () => repairCommand('fix-message', async () => {
  if (!fixRestartArmed) { fixRestartArmed = true; $('fix-restart').textContent = 'Confirmar: reiniciar en 30 s'; return; }
  await api.osUpdatesRestart(); $('fix-restart').disabled = true; $('fix-restart').textContent = 'Reiniciando en 30 s…';
});
$('tpm-scan').onclick = () => { void readTpmPast(); void repairCommand('tpm-message', () => api.tpmScan()); };
$('tpm-bios').onclick = () => repairCommand('tpm-bios-text', async () => {
  const button = $('tpm-bios'), text = $('tpm-bios-text'), run = tpmBiosReady; tpmBiosReady = false; button.disabled = true;
  text.textContent = run ? 'Trabajando… Si Windows pide permiso de administrador, acéptalo. No apagues el equipo.' : 'Revisando la BIOS y Windows Update (hasta 1 minuto)…';
  try {
    if (run) { const result = await api.tpmBiosRun(); text.textContent = result.message; button.textContent = 'Buscar BIOS nueva'; return; }
    const plan = await api.tpmBiosCheck(); text.textContent = plan.blocked || plan.description; tpmBiosReady = !plan.blocked; button.textContent = plan.blocked ? 'Buscar BIOS nueva' : plan.label;
  } catch (error) { button.textContent = 'Buscar BIOS nueva'; throw error; } finally { button.disabled = false; }
});
$('tpm-fix').onclick = () => repairCommand('tpm-message', async () => {
  const fixes = [...(repairsView?.tpm?.diagnosis?.fixes || [])].sort((a, b) => (a === 'device' ? -1 : b === 'device' ? 1 : 0));
  if (!fixes.length) return;
  tpmQueue = fixes.slice(1); renderTpm();
  await api.tpmFix(fixes[0]);
});
$('tpm-hello').onclick = () => repairCommand('tpm-extra-message', async () => {
  if (!tpmHelloArmed) { tpmHelloArmed = true; $('tpm-hello').textContent = 'Confirmar: borrar los PIN'; $('tpm-extra-message').textContent = 'Todos los usuarios de este equipo tendrán que crear su PIN de nuevo (con su contraseña).'; return; }
  tpmHelloArmed = false; $('tpm-hello').textContent = 'Restablecer PIN';
  await api.tpmFix('hello'); $('tpm-extra-message').textContent = 'Listo. Cierra sesión y entra con tu contraseña: Windows pedirá crear un PIN nuevo.';
});
$('tpm-office').onclick = () => repairCommand('tpm-extra-message', async () => {
  $('tpm-office').disabled = true;
  try { const result = await api.tpmOfficeReset(); $('tpm-extra-message').textContent = result.message; } finally { $('tpm-office').disabled = false; }
});
// ---- Controladores (Catálogo de Microsoft Update y NVIDIA) ----
let drvView = null, drvResults = new Map(), drvArmed = '', drvScanning = false, drvGpu = null, drvRestartArmed = false, drvRequested = false;
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
const drvMb = bytes => (bytes >= 1e9 ? (bytes / 1e9).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(bytes / 1e6)) + ' MB');
function drvChip(device) {
  const result = drvResults.get(device.id);
  if (device.problem) return ['Con problema', 'bad'];
  if (!result || result.loading) return result?.loading ? ['Buscando…', 'none'] : null;
  if (result.error) return ['Sin conexión', 'none'];
  if (!result.drivers?.length) return [device.ids?.length ? 'Sin versiones en el catálogo' : 'Sin Id específica', 'none'];
  return result.drivers[0].compare > 0 ? ['Versión más nueva', 'new'] : ['Al día', 'ok'];
}
function drvResultList(device, result) {
  const list = el('ul', 'drv-results');
  if (result.loading) { list.append(el('p', '', 'Buscando en el Catálogo de Microsoft Update…')); return list; }
  if (result.error) { list.append(el('p', '', result.error)); return list; }
  if (!result.drivers.length) { list.append(el('p', '', device.ids?.length ? 'El Catálogo de Microsoft no tiene controladores para «' + (result.searched || device.ids[0]) + '». Windows Update o el fabricante pueden tener uno (mira Actualizar Windows).' : 'Este dispositivo no tiene una Id de hardware específica para buscar.')); return list; }
  list.append(el('p', '', 'Buscado con: ' + result.searched));
  const busy = !!drvView?.job?.busy;
  for (const driver of result.drivers) {
    const row = el('li', 'drv-result');
    const text = el('span'); text.append(el('b', '', driver.version), el('small', '', ' · ' + driver.date + ' · ' + drvMb(driver.size) + ' · ' + (driver.compare > 0 ? 'más nueva que la instalada' : driver.compare === 0 ? 'la que tienes' : 'más antigua')));
    const key = device.id + '|' + driver.id;
    const button = el('button', driver.compare > 0 ? 'primary' : 'secondary', drvArmed === key ? 'Confirmar instalar' : driver.compare === 0 ? 'Reinstalar' : 'Instalar');
    button.type = 'button'; button.disabled = busy || !serviceReady(osuState);
    button.onclick = () => repairCommand('drv-message', async () => {
      if (drvArmed !== key) { drvArmed = key; renderDrivers(); return; }
      drvArmed = ''; await api.driverInstall({ device: device.id, update: driver.id, title: device.name + ' ' + driver.version, version: driver.version });
    });
    row.append(text, button); list.append(row);
  }
  return list;
}
async function drvSearch(device) {
  drvResults.set(device.id, { loading: true }); renderDrivers();
  try { drvResults.set(device.id, await api.driversSearch(device.id)); }
  catch (error) { drvResults.set(device.id, { error: cleanError(error), drivers: [] }); }
  renderDrivers();
}
function renderDrivers() {
  if (currentPage !== 'drivers') return;
  const ready = serviceReady(osuState), job = drvView?.job || {}, devices = drvView?.devices || null;
  $('drv-setup').hidden = !osuState?.supported || ready;
  $('drv-activate').textContent = osuState?.service?.outdated ? 'Actualizar servicio' : 'Activar';
  const problems = (devices || []).filter(device => device.problem).length;
  const newer = (devices || []).filter(device => drvResults.get(device.id)?.drivers?.[0]?.compare > 0).length;
  $('drv-headline').textContent = !ready ? 'Servicio sin activar' : job.busy ? (job.title || 'Instalando…') : !devices ? 'Leyendo los dispositivos…'
    : problems ? problems + (problems === 1 ? ' dispositivo con problema' : ' dispositivos con problemas') : newer ? newer + (newer === 1 ? ' controlador con versión más nueva' : ' controladores con versión más nueva') : devices.length + ' dispositivos';
  $('drv-icon').dataset.state = job.busy || drvScanning ? 'busy' : problems ? 'error' : devices ? 'ok' : 'idle';
  if (job.busy || job.finished) $('drv-message').textContent = job.message || '';
  $('drv-refresh').disabled = !ready || drvScanning; $('drv-scan-all').disabled = !ready || !devices || drvScanning || !!job.busy;
  const active = !!job.busy;
  $('drv-progress').hidden = !active && !drvScanning;
  if (active) { $('drv-bar-fill').style.setProperty('width', Math.max(2, job.phase === 'download' ? job.progress : job.phase === 'done' ? 100 : 60) + '%'); $('drv-percent').textContent = job.phase === 'download' ? job.progress + '%' : ''; $('drv-current').textContent = job.message || ''; }
  $('drv-reboot').hidden = !(job.reboot && !job.busy);
  // Tarjeta de video
  const gpu = (devices || []).find(device => device.class === 'Display' && /nvidia/i.test(device.name)) || (devices || []).find(device => device.class === 'Display');
  $('drv-gpu').hidden = !gpu;
  if (gpu) {
    $('drv-gpu-name').textContent = gpu.name + ' · controlador ' + (gpu.version || '—') + (drvGpu?.installed ? ' (NVIDIA ' + drvGpu.installed + ')' : '');
    const nvidia = /nvidia/i.test(gpu.name);
    $('drv-gpu-nvidia').parentElement.hidden = !nvidia;
    $('drv-gpu-latest').textContent = !nvidia ? '' : drvGpu === null ? 'Buscando la última versión de NVIDIA…' : drvGpu.error ? drvGpu.error : drvGpu.version ? (drvGpu.newer ? 'Disponible: ' : 'Ya tienes la última: ') + drvGpu.name + ' ' + drvGpu.version + ' (' + drvGpu.date + ', ' + drvGpu.size + ')' : 'NVIDIA no tiene un controlador para esta tarjeta.';
    $('drv-gpu-nvidia').disabled = !ready || !!job.busy || !drvGpu?.version;
    $('drv-gpu-nvidia').textContent = drvArmed === 'gpu' ? 'Confirmar: descargar e instalar' : drvGpu?.newer ? 'Actualizar a ' + drvGpu.version : 'Reinstalar ' + (drvGpu?.version || '');
    $('drv-gpu-chip').hidden = !drvGpu?.version; $('drv-gpu-chip').textContent = drvGpu?.newer ? 'Versión nueva' : 'Al día'; $('drv-gpu-chip').dataset.tone = drvGpu?.newer ? 'new' : 'ok';
    $('drv-gpu-catalog').onclick = () => { void drvSearch(gpu); };
  }
  // Lista
  const filter = $('drv-filter').value.trim().toLowerCase();
  const shown = (devices || []).filter(device => !filter || [device.name, device.manufacturer, device.group, ...(device.hardwareIds || [])].join(' ').toLowerCase().includes(filter));
  $('drv-count').textContent = devices ? shown.length + ' de ' + devices.length : '';
  const items = []; let group = '';
  for (const device of shown) {
    if (device.group !== group) { group = device.group; items.push(el('li', 'drv-group', group)); }
    const item = el('li', 'drv-item'); if (device.problem) item.dataset.problem = String(device.problem);
    const row = el('div', 'drv-row'), text = el('div', 'osu-item-text');
    text.append(el('b', '', device.name), el('small', '', [device.version && 'Versión ' + device.version, device.date, device.provider].filter(Boolean).join(' · ') || 'Sin controlador'));
    row.append(text);
    const chip = drvChip(device); if (chip) { const tag = el('span', 'osu-chip', chip[0]); tag.dataset.tone = chip[1]; row.append(tag); }
    const result = drvResults.get(device.id);
    const button = el('button', 'secondary', result && !result.loading ? 'Buscar de nuevo' : 'Buscar controlador'); button.type = 'button'; button.disabled = !!result?.loading || !device.ids?.length;
    button.onclick = () => { void drvSearch(device); };
    row.append(button); item.append(row);
    if (result) item.append(drvResultList(device, result));
    items.push(item);
  }
  $('drv-list').replaceChildren(...items);
}
async function openDrivers() {
  if (busy) return;
  show('drivers'); status('Controladores.'); $('drv-back').focus();
  drvArmed = ''; drvRestartArmed = false; $('drv-restart').textContent = 'Reiniciar ahora';
  try {
    osuState = await api.osUpdatesState(); drvView = await api.driversState(); renderDrivers(); void drvCheckGpu();
    if (serviceReady(osuState) && (!drvView.devices || !drvRequested)) { drvRequested = true; await api.driversList(); }
  } catch (error) { $('drv-message').textContent = cleanError(error); }
}
async function drvCheckGpu() {
  const gpu = (drvView?.devices || []).find(device => device.class === 'Display' && /nvidia/i.test(device.name));
  if (!gpu || drvGpu) return;
  drvGpu = null; renderDrivers();
  try { drvGpu = (await api.gpuCheck(gpu.id)) || {}; } catch (error) { drvGpu = { error: 'No se pudo consultar a NVIDIA: ' + cleanError(error) }; }
  renderDrivers();
}
$('home-drivers').onclick = () => { void openDrivers(); };
$('drv-back').onclick = backToFix;
$('drv-filter').oninput = () => renderDrivers();
$('drv-refresh').onclick = () => repairCommand('drv-message', async () => { drvResults.clear(); drvGpu = null; $('drv-headline').textContent = 'Leyendo los dispositivos…'; await api.driversList(); });
$('drv-activate').onclick = () => repairCommand('drv-message', async () => { $('drv-activate').disabled = true; try { osuState = await api.osUpdatesActivate(); drvRequested = false; await openDrivers(); } finally { $('drv-activate').disabled = false; } });
$('drv-scan-all').onclick = () => repairCommand('drv-message', async () => {
  const devices = (drvView?.devices || []).filter(device => device.ids?.length);
  drvScanning = true; renderDrivers();
  try {
    let index = 0, done = 0;
    const worker = async () => { while (index < devices.length && currentPage === 'drivers') { const device = devices[index++]; await drvSearch(device); done++; $('drv-current').textContent = 'Buscando ' + done + ' de ' + devices.length + '…'; $('drv-bar-fill').style.setProperty('width', Math.round(done / devices.length * 100) + '%'); } };
    await Promise.all([worker(), worker()]);
  } finally { drvScanning = false; renderDrivers(); }
  const newer = devices.filter(device => drvResults.get(device.id)?.drivers?.[0]?.compare > 0).length;
  $('drv-message').textContent = newer ? 'Hay ' + newer + (newer === 1 ? ' controlador con versión más nueva.' : ' controladores con versión más nueva.') + ' Elige cuáles instalar.' : 'Todos los controladores del catálogo están al día.';
});
$('drv-gpu-nvidia').onclick = () => repairCommand('drv-message', async () => {
  const gpu = (drvView?.devices || []).find(device => device.class === 'Display' && /nvidia/i.test(device.name));
  if (!gpu) return;
  if (drvArmed !== 'gpu') { drvArmed = 'gpu'; $('drv-message').textContent = 'Se descargará el controlador oficial de NVIDIA (' + (drvGpu?.size || '') + ') y se instalará sin ventanas. La pantalla puede parpadear.'; renderDrivers(); return; }
  drvArmed = ''; await api.gpuInstall(gpu.id);
});
$('drv-restart').onclick = () => repairCommand('drv-message', async () => {
  if (!drvRestartArmed) { drvRestartArmed = true; $('drv-restart').textContent = 'Confirmar: reiniciar en 30 s'; return; }
  await api.osUpdatesRestart(); $('drv-restart').disabled = true; $('drv-restart').textContent = 'Reiniciando en 30 s…';
});

// ---- Diagnóstico del PC ----
let diagView = null, diagMemoryArmed = false;
const DIAG_LABEL = { ok: 'Bien', warn: 'Revisar', error: 'Problema' };
const DIAG_ACTIONS = { 'fix': 'Reparar', drivers: 'Controladores', tpm: 'Ver TPM', internet: 'Test de internet', osupdates: 'Actualizar', 'memory-test': 'Programar prueba', 'sound-test': 'Probar sonido', 'diag:full': 'Test completo' };
function diagAction(action) {
  if (action.startsWith('fix:')) { const id = action.slice(4); void openRepairs('fixall').then(() => { fixSelected = new Set([id]); $('fix-advanced').open = true; renderFix(); }); }
  else if (action === 'drivers') void openDrivers();
  else if (action === 'tpm') void openRepairs('tpm');
  else if (action === 'internet') $('home-internet').click();
  else if (action === 'osupdates') void openOsUpdates();
  else if (action === 'memory-test') $('diag-memory').click();
  else if (action === 'sound-test') $('diag-sound').click();
  else if (action === 'diag:full') $('diag-full').click();
}
function renderDiag() {
  if (currentPage !== 'diag') return;
  const ready = serviceReady(osuState), state = diagView || {}, diagnosis = state.diagnosis;
  $('diag-setup').hidden = !osuState?.supported || ready;
  $('diag-activate').textContent = osuState?.service?.outdated ? 'Actualizar servicio' : 'Activar';
  $('diag-quick').disabled = $('diag-full').disabled = !ready || !!state.busy;
  $('diag-memory').disabled = !ready;
  $('diag-headline').textContent = !ready ? 'Servicio sin activar' : state.busy ? 'Revisando el PC…' : diagnosis ? diagnosis.title : 'Revisa todo el equipo';
  if (state.busy) $('diag-message').textContent = state.message || '';
  else if (diagnosis) $('diag-message').textContent = diagnosis.full ? 'Incluye el test completo de rendimiento y disco.' : 'Para medir el rendimiento y revisar el disco a fondo, usa «Test completo».';
  $('diag-icon').dataset.state = state.busy ? 'busy' : !diagnosis ? 'idle' : diagnosis.status === 'ok' ? 'ok' : diagnosis.status === 'warn' ? 'reboot' : 'error';
  $('diag-last').textContent = state.lastRun ? 'Último diagnóstico: ' + osuDate(state.lastRun) : 'Sin diagnóstico todavía';
  const order = { error: 0, warn: 1, ok: 2 };
  $('diag-grid').replaceChildren(...(diagnosis?.categories || []).slice().sort((a, b) => order[a.status] - order[b.status]).map(cat => {
    const card = el('article', 'diag-card'); card.dataset.status = cat.status; card.dataset.category = cat.id;
    const head = el('div', 'diag-card-head'); const chip = el('span', 'osu-chip', DIAG_LABEL[cat.status]); chip.dataset.tone = cat.status;
    head.append(el('h3', '', cat.title), chip);
    const facts = el('dl', 'diag-facts'); for (const [label, value] of cat.facts) facts.append(el('dt', '', label), el('dd', '', value));
    const findings = el('ul', 'diag-findings');
    for (const finding of cat.findings) {
      const item = el('li'); item.dataset.level = finding.level; item.append(el('span', '', finding.text));
      if (finding.action) { const label = DIAG_ACTIONS[finding.action] || DIAG_ACTIONS[finding.action.split(':')[0]] || 'Abrir'; const button = el('button', 'secondary', label); button.type = 'button'; button.onclick = () => diagAction(finding.action); item.append(button); }
      findings.append(item);
    }
    card.append(head, facts, findings); return card;
  }));
}
async function openDiag() {
  if (busy) return;
  show('diag'); status('Diagnóstico del PC.'); $('diag-back').focus();
  diagMemoryArmed = false; $('diag-memory').textContent = 'Probar la RAM al reiniciar'; $('diag-tool-message').textContent = '';
  try { osuState = await api.osUpdatesState(); diagView = await api.diagState(); renderDiag(); } catch (error) { $('diag-message').textContent = cleanError(error); }
}
// Prueba de parlantes: un tono corto a la izquierda y otro a la derecha.
function soundTest() {
  const context = new AudioContext();
  const beep = (pan, at) => { const osc = context.createOscillator(), gain = context.createGain(), panner = context.createStereoPanner(); osc.frequency.value = pan < 0 ? 523 : 659; panner.pan.value = pan; gain.gain.setValueAtTime(0, context.currentTime + at); gain.gain.linearRampToValueAtTime(0.25, context.currentTime + at + 0.05); gain.gain.linearRampToValueAtTime(0, context.currentTime + at + 0.6); osc.connect(gain).connect(panner).connect(context.destination); osc.start(context.currentTime + at); osc.stop(context.currentTime + at + 0.65); };
  beep(-1, 0); beep(1, 0.8);
  $('diag-tool-message').textContent = 'Debiste oír un tono a la izquierda y otro a la derecha. Si no se oyó nada, revisa el volumen o usa «Reparar» en Sonido.';
  setTimeout(() => context.close(), 2000);
}
$('home-diag').onclick = () => { void openDiag(); };
$('diag-back').onclick = backToFix;
$('diag-quick').onclick = () => repairCommand('diag-message', () => api.diagRun(false));
$('diag-full').onclick = () => repairCommand('diag-message', () => api.diagRun(true));
$('diag-sound').onclick = () => soundTest();
$('diag-internet').onclick = () => $('home-internet').click();
$('diag-memory').onclick = () => repairCommand('diag-tool-message', async () => {
  if (!diagMemoryArmed) { diagMemoryArmed = true; $('diag-memory').textContent = 'Confirmar: probar al reiniciar'; $('diag-tool-message').textContent = 'Al próximo reinicio Windows revisará la RAM (10 a 20 minutos) antes de entrar. No reinicia ahora.'; return; }
  diagMemoryArmed = false; $('diag-memory').textContent = 'Probar la RAM al reiniciar'; await api.diagMemoryTest();
});

// ---- Asistente de IA (bajo el avatar en Inicio) ----
let aiView = null, aiHistory = [], aiBusy = false, aiReady = false, aiChatId = crypto.randomUUID(), aiUsageNow = null;
const aiNumber = value => (value >= 1e6 ? (value / 1e6).toFixed(1).replace('.', ',') + ' M' : value >= 1000 ? (value / 1000).toFixed(1).replace('.', ',') + ' mil' : String(value || 0));
const AI_PAGES = { onedrive: () => openLab('onedrive'), ai: async message => { widgetCommand('home'); if (/^[0-9a-f-]{36}$/.test(message?.chat || '')) await aiOpenChat(message.chat); setTimeout(() => $('ai-input').focus(), 300); }, internet: () => $('home-internet').click(), osupdates: () => openOsUpdates(), fixall: () => openRepairs('fixall'), tpm: () => openRepairs('tpm'), drivers: () => openDrivers(), diag: () => openDiag(), vpn: () => $('home-vpn').click() };
// Formato simple de las respuestas (negritas, código y listas) armado con nodos, sin HTML.
function aiInline(parent, text) {
  for (const part of String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (/^\*\*[^*]+\*\*$/.test(part)) parent.append(el('strong', '', part.slice(2, -2)));
    else if (/^`[^`]+`$/.test(part)) parent.append(el('code', '', part.slice(1, -1)));
    else if (part) parent.append(document.createTextNode(part));
  }
}
function aiRich(text) {
  const box = el('div', 'ai-text'); let list = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim(), bullet = line.match(/^[-*•]\s+(.*)$/), number = line.match(/^(\d+)[.)]\s+(.*)$/);
    if (bullet || number) {
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag); if (number && number[1] !== '1') list.start = Number(number[1]); box.append(list); }
      const item = el('li'); aiInline(item, bullet ? bullet[1] : number[2]); list.append(item); continue;
    }
    list = null;
    if (!line) continue;
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    const paragraph = el(heading ? 'b' : 'p'); aiInline(paragraph, heading ? heading[1] : line); box.append(paragraph);
  }
  return box;
}
// Resultados de tareas y avisos que se envían a la IA: se muestran como nota, no como mensaje del usuario.
const aiIsResult = text => /^\[(Resultado de la tarea|El servicio de LumaCast)/.test(String(text || ''));
function aiAdd(role, text, meta) {
  if (role === 'user' && aiIsResult(text)) role = 'note';
  const item = el('div', 'ai-msg'); item.dataset.role = role;
  if (role === 'assistant') item.append(aiRich(text)); else item.append(document.createTextNode(text));
  if (meta) item.append(el('small', '', meta));
  $('ai-log').hidden = false; $('home').classList.add('ai-active'); $('ai-log').append(item); $('ai-log').scrollTop = $('ai-log').scrollHeight;
  return item;
}
function aiRepairCard(ui) {
  const card = el('div', 'ai-action');
  card.append(el('span', '', 'Reparación sugerida: ' + ui.titles.join(', ') + (ui.reason ? '. ' + ui.reason : '')));
  const row = el('div'), run = el('button', 'primary', 'Reparar ahora'), open = el('button', 'secondary', 'Ver en Arregla todo');
  run.type = open.type = 'button';
  run.onclick = async () => {
    run.disabled = true;
    try { await api.repairsRun(ui.ids); run.textContent = 'Reparando…'; aiAdd('note', 'Reparación iniciada. Puedes ver el avance en Arregla todo.'); }
    catch (error) { run.disabled = false; aiAdd('error', cleanError(error)); }
  };
  open.onclick = () => { void openRepairs('fixall').then(() => { fixSelected = new Set(ui.ids); renderFix(); }); };
  row.append(run, open); card.append(row);
  $('ai-log').append(card); $('ai-log').scrollTop = $('ai-log').scrollHeight;
}
// Tarea propuesta por la IA (ejecutar_tarea): se ve el comando y solo corre con «Ejecutar». El
// resultado vuelve a la IA para que siga.
const aiTaskResult = (ui, result) => '[Resultado de la tarea «' + ui.description + '»] ' + (result.ok ? 'Terminó bien.' : 'Terminó con error (código ' + result.code + ').') + (result.output ? '\nSalida:\n' + result.output : ' Sin salida.');
function aiTaskCard(ui) {
  const card = el('div', 'ai-action ai-task');
  card.append(el('span', '', (ui.admin ? 'Tarea como administrador: ' : 'Tarea: ') + ui.description), el('pre', 'ai-task-code', ui.command));
  const row = el('div'), run = el('button', 'primary', ui.label || 'Ejecutar'), cancel = el('button', 'secondary', 'Cancelar');
  run.type = cancel.type = 'button';
  run.onclick = async () => {
    run.disabled = cancel.disabled = true; run.textContent = ui.admin ? 'Acepta el permiso de Windows…' : 'Ejecutando tareas…';
    try { const result = await api.aiTaskRun(ui.id); run.textContent = result.ok ? 'Listo' : 'Terminó con error'; void aiChatSend(aiTaskResult(ui, result)); }
    catch (error) { run.textContent = ui.label || 'Ejecutar'; run.disabled = cancel.disabled = false; aiAdd('error', cleanError(error)); }
  };
  cancel.onclick = () => { run.disabled = cancel.disabled = true; cancel.textContent = 'Cancelada'; };
  row.append(run, cancel); card.append(row);
  $('ai-log').append(card); $('ai-log').scrollTop = $('ai-log').scrollHeight;
}
// Servicio de LumaCast sin activar o desactualizado: botón aquí mismo (permiso de Windows) y la IA reintenta.
function aiServiceCard(ui) {
  const card = el('div', 'ai-action');
  card.append(el('span', '', ui.text));
  const row = el('div'), run = el('button', 'primary', ui.label); run.type = 'button';
  run.onclick = async () => {
    run.disabled = true; run.textContent = 'Acepta el permiso de Windows…';
    try { await api.aiServiceUpdate(); run.textContent = 'Servicio listo'; void aiChatSend('[El servicio de LumaCast quedó listo. Reintenta lo que te pedí.]'); }
    catch (error) { run.disabled = false; run.textContent = ui.label; aiAdd('error', cleanError(error)); }
  };
  row.append(run); card.append(row);
  $('ai-log').append(card); $('ai-log').scrollTop = $('ai-log').scrollHeight;
}
// Aro de uso: se llena según el tope diario o semanal (el que vaya más alto) de la cuota del modelo
// elegido. Los modelos que comparten cuota muestran el mismo porcentaje.
const aiBudget = (usage, key) => usage.budget?.[key] || usage.budget?.[''];
const aiReset = (time, weekly) => { const date = new Date(time); return weekly ? 'Se restablece el ' + date.toLocaleDateString('es-CL', { weekday: 'long' }) + ' a las ' + date.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }) : 'Se restablece a las ' + date.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hour12: false }); };
function aiUsageChip(usage) {
  if (!usage) return;
  aiUsageNow = usage;
  const option = $('ai-model').selectedOptions[0], budget = option?.dataset.quota && aiBudget(usage, option.dataset.quota);
  if (!budget) return;
  const ring = $('ai-usage-open');
  $('ai-ring-fill').style.setProperty('stroke-dasharray', budget.percent + ' 100');
  $('ai-ring-text').textContent = budget.percent + '%';
  ring.dataset.level = budget.percent >= 100 ? 'full' : budget.percent >= 80 ? 'high' : 'ok';
  ring.setAttribute('aria-label', 'Consumo IA de ' + option.textContent + ': ' + budget.percent + ' % del tope (' + budget.day.used + ' de ' + budget.day.limit + ' hoy, ' + budget.week.used + ' de ' + budget.week.limit + ' esta semana)');
  $('ai-pop-provider').textContent = option.textContent;
  $('ai-pop-note').textContent = (budget.spent ? 'Se acabó el cupo gratis de hoy. ' : budget.day.used + ' de ' + budget.day.limit + ' solicitudes hoy. ') + (option.dataset.shared ? 'Cuota compartida: ' + option.dataset.shared + '.' : 'Cuota propia de este modelo.');
  for (const [key, part, weekly] of [['day', budget.day, false], ['week', budget.week, true]]) {
    $('ai-pop-' + key + '-text').textContent = aiReset(part.resetsAt, weekly) + ' · ' + part.percent + ' %';
    $('ai-pop-' + key + '-bar').style.setProperty('width', part.percent + '%');
    $('ai-pop-' + key + '-bar').dataset.level = part.percent >= 100 ? 'full' : part.percent >= 80 ? 'high' : 'ok';
  }
}
const aiPopClose = () => { $('ai-usage-pop').hidden = true; $('ai-usage-open').setAttribute('aria-expanded', 'false'); };
document.addEventListener('pointerdown', event => { if (!$('ai-usage-pop').hidden && !event.target.closest('#ai-usage-pop, #ai-usage-open')) aiPopClose(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('ai-usage-pop').hidden) aiPopClose(); });
async function aiInit(refresh = false) {
  try {
    aiView = await api.aiState();
    const connected = aiView.providers.filter(provider => provider.connected);
    const select = $('ai-model'); select.replaceChildren();
    if (!connected.length) { select.append(new Option('Sin modelo disponible', '')); select.disabled = true; $('ai-input').placeholder = aiView.profile === 'empresa' ? 'Conecta Claude en Configuraciones › Perfil para usar TI empresa' : 'Los modelos gratis de LumaCast no están disponibles: revisa la conexión a internet'; aiReady = true; return; }
    select.disabled = false; $('ai-input').placeholder = 'Pregúntale a la IA: «no tengo sonido», «el PC anda lento»…';
    let first = null;
    for (const provider of connected) {
      // Modelos gratis de LumaCast: una lista simple, sin títulos de grupo (Gemini, GPT-OSS, Llama, Mistral).
      const groupFor = () => select;
      try {
        const models = await api.aiModels(provider.id, refresh);
        for (const model of models) { const option = new Option(model.name + (model.tools ? '' : ' (solo chat)'), provider.id + '|' + model.id); option.dataset.quota = model.quota; option.dataset.shared = model.shared || ''; groupFor(model.family || provider.name).append(option); first = first || option.value; }
        if (!models.length) groupFor(provider.name).append(Object.assign(new Option('Sin modelos gratis disponibles', ''), { disabled: true }));
      } catch (error) { groupFor(provider.name).append(Object.assign(new Option(cleanError(error), ''), { disabled: true })); }
    }
    const saved = aiView.selected ? aiView.selected.provider + '|' + aiView.selected.model : '';
    const value = [...select.options].some(option => option.value === saved && saved) ? saved : first;
    if (value) { select.value = value; if (value !== saved) { const [provider, ...rest] = value.split('|'); await api.aiSelect(provider, rest.join('|')); } }
    aiUsageChip(aiView.usage);
    aiReady = true;
  } catch (error) { $('ai-input').placeholder = cleanError(error); }
}
$('ai-model').onchange = () => { const [provider, ...rest] = $('ai-model').value.split('|'); aiUsageChip(aiUsageNow); if (provider) void api.aiSelect(provider, rest.join('|')).catch(error => aiAdd('error', cleanError(error))); };
$('ai-form').onsubmit = event => {
  event.preventDefault();
  const text = $('ai-input').value.trim();
  if (!text || aiBusy) return;
  $('ai-input').value = '';
  void aiChatSend(text);
};
// Pedidos de acción («imprime…», «abre…», «crea…») muestran «Ejecutando tareas…»; preguntas, «Pensando…».
const TASK_WORDS = /(^|[^a-záéíóúñ])(imprim|abr(e|ir|a|eme)\b|crea|ejecut|instal|desinstal|reinici|arregl|repar|conect|desconect|borr|elimin|limpi|vac[ií]a|cambi|configur|activ|desactiv|apag|enciend|cierr|mide|medir|actualiz|muev|copi|renombr|descarg|optimiz|liber|predetermin|haz |hazme|pon |sube |baja |agreg|instál|ábr)/i;
const WAIT_TASK = 'Ejecutando tareas…', WAIT_THINK = 'Pensando…';
const waitText = text => !/^\[/.test(String(text || '')) && TASK_WORDS.test(String(text || '')) ? WAIT_TASK : WAIT_THINK;
let aiWaiting = null;
const AI_AGENT_NAMES = { red: 'Redes y VPN', impresoras: 'Impresoras', office: 'Office y OneDrive', equipo: 'Diagnóstico del PC', tareas: 'Tareas', general: 'Soporte general' };
const aiMood = (mood, time) => { const orb = document.querySelector('#home .avatar-wrap'); if (mood) LumaMood.show(orb, mood, time); else LumaMood.clear(orb); };
async function aiChatSend(text) {
  // Un resultado de tarea que llega mientras la IA responde espera su turno.
  while (aiBusy) await new Promise(resolve => setTimeout(resolve, 300));
  if (!aiView) { try { aiView = await api.aiState(); } catch {} }
  if (!aiView?.providers?.some(provider => provider.connected)) { void openAiDialog(aiView?.profile === 'empresa' ? 'profile' : 'accounts'); return; }
  aiHistory.push({ role: 'user', content: text });
  aiAdd('user', text);
  // El avatar reacciona a cómo le hablan; mientras espera, piensa o trabaja.
  const feeling = LumaMood.feeling(text), waitMood = waitText(text) === WAIT_TASK ? 'trabajando' : 'pensando';
  aiMood(feeling || waitMood);
  const moodWait = feeling ? setTimeout(() => aiMood(waitMood, 0), 2600) : (aiMood(waitMood, 0), null);
  aiBusy = true; $('ai-send').disabled = true;
  const thinking = aiAdd('note', waitText(text)); aiWaiting = thinking; window.LumaMotion?.wake();
  const model = $('ai-model').selectedOptions[0]?.textContent || '';
  const started = performance.now();
  try {
    const result = await api.aiSend(aiHistory.map(({ role, content }) => ({ role, content })));
    thinking.remove();
    const last = result.usage?.recent?.find(item => item.action === 'chat' || item.action === 'chat (tras herramienta)');
    for (const step of result.steps) {
      if (step.ui?.type === 'repair') aiRepairCard(step.ui);
      else if (step.ui?.type === 'task') aiTaskCard(step.ui);
      else if (step.ui?.type === 'service') aiServiceCard(step.ui);
    }
    clearTimeout(moodWait);
    const pending = result.steps.some(step => ['task', 'repair', 'service'].includes(step.ui?.type));
    aiMood(pending ? null : LumaMood.resultMood({ acted: result.steps.some(step => !/^(ver_|hacer_|medir_|insideops_)/.test(step.tool)) }) || feeling);
    if (result.notice) aiAdd('note', result.notice);
    // Quién respondió: el agente especialista (o la cadena si derivó) y el modelo realmente usado.
    const meta = (result.agents || []).map(id => AI_AGENT_NAMES[id] || id).join(' → ') + ' · ' + (result.switched?.length ? result.model : model) + ' · ' + ((performance.now() - started) / 1000).toFixed(1).replace('.', ',') + ' s' + (last ? ' · ' + aiNumber(last.input + last.output) + ' tokens' : '') + (result.steps.length ? ' · usó ' + result.steps.map(step => step.tool.replace(/_/g, ' ')).join(', ') : '');
    aiHistory.push({ role: 'assistant', content: result.text, meta });
    aiAdd('assistant', result.text, meta);
    aiUsageChip(result.usage);
    void api.aiChatSave({ id: aiChatId, profile: aiView?.profile, messages: aiHistory }).catch(() => {});
  } catch (error) { clearTimeout(moodWait); aiMood('error'); thinking.remove(); aiHistory.pop(); aiAdd('error', cleanError(error)); }
  finally { aiBusy = false; aiWaiting = null; $('ai-send').disabled = false; $('ai-input').focus(); }
}
function aiNewChat() { aiHistory = []; aiChatId = crypto.randomUUID(); $('ai-log').replaceChildren(); $('ai-log').hidden = true; $('home').classList.remove('ai-active'); }
$('ai-clear').onclick = () => { aiNewChat(); $('ai-input').focus(); };
async function aiOpenChat(id) {
  const chat = await api.aiChatGet(id); if (!chat) return;
  aiNewChat(); aiChatId = chat.id; aiHistory = chat.messages.map(({ role, content, meta }) => ({ role, content, meta }));
  for (const message of aiHistory) aiAdd(message.role, message.content, message.meta);
  $('ai-dialog').close(); show('home'); $('ai-input').focus();
}
async function renderAiChats() {
  const chats = await api.aiChats().catch(() => []);
  const panel = $('ai-chats-panel');
  if (!chats.length) { panel.replaceChildren(el('p', 'inet-note', 'Aún no hay chats guardados. Cada conversación se guarda sola, cifrada en este equipo.')); return; }
  panel.replaceChildren(...chats.map(chat => {
    const row = el('div', 'ai-chat-row'); row.dataset.chat = chat.id; if (chat.id === aiChatId) row.dataset.current = 'true';
    const open = el('button', 'ai-chat-open'); open.type = 'button';
    open.append(el('b', '', chat.title), el('small', '', new Date(chat.updated).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' · ' + chat.count + ' mensajes'));
    open.onclick = () => void aiOpenChat(chat.id);
    const remove = el('button', 'icon-button', '✕'); remove.type = 'button'; remove.title = 'Borrar este chat'; remove.setAttribute('aria-label', 'Borrar el chat ' + chat.title);
    remove.onclick = async () => { await api.aiChatDelete(chat.id); if (chat.id === aiChatId) aiNewChat(); void renderAiChats(); };
    row.append(open, remove); return row;
  }));
}
function aiTab(tab) {
  const chats = tab === 'chats';
  for (const name of ['chats', 'accounts', 'profile', 'log']) { $('ai-tab-' + name).setAttribute('aria-selected', String(tab === name)); $('ai-' + name + '-panel').hidden = tab !== name; }
  if (chats) void renderAiChats();
  if (tab === 'accounts') void renderAiModels(true);
  if (tab === 'log') void renderAiLog();
  if (tab === 'profile') void renderProfile();
}
$('ai-tab-chats').onclick = () => aiTab('chats');
$('ai-tab-accounts').onclick = () => aiTab('accounts');
$('ai-tab-profile').onclick = () => aiTab('profile');
$('ai-tab-log').onclick = () => aiTab('log');
const AI_TOOL_NAMES = { ver_bios: 'Revisó la BIOS', actualizar_windows: 'Actualizó Windows', ver_procesos: 'Revisó programas en uso', ver_red: 'Revisó la red', ver_impresoras: 'Revisó impresoras', ver_sonido: 'Revisó el sonido', ver_espacio: 'Revisó el espacio en disco', ver_errores_recientes: 'Revisó errores de Windows', ver_programas_inicio: 'Revisó programas de inicio', renovar_ip: 'Renovó la IP', reconectar_wifi: 'Reconectó el Wi-Fi', reiniciar_servicio: 'Reinició un servicio', vaciar_cola_impresion: 'Vació la cola de impresión', cerrar_programa: 'Cerró un programa', reiniciar_explorador: 'Reinició el Explorador', reparacion_rapida: 'Reparación rápida', imprimir_pagina_prueba: 'Imprimió una página de prueba', imprimir_documento: 'Imprimió', predeterminar_impresora: 'Cambió la impresora predeterminada', abrir_programa: 'Abrió un programa', ejecutar_tarea: 'Ejecutó una tarea', actualizar_servicio: 'Actualizó el servicio de LumaCast', reiniciar_onedrive: 'Reinició OneDrive', conectar_vpn: 'Conectó la VPN', desconectar_vpn: 'Desconectó la VPN', medir_velocidad: 'Midió la velocidad', ver_onedrive: 'Revisó OneDrive' };
// Los mismos modelos del selector del chat, con lo usado de su cupo (el mayor entre el día y la semana).
async function renderAiModels(refresh = false) {
  if (refresh) { try { aiUsageChip(await api.aiUsage()); } catch { /* se muestra lo último que se supo */ } }
  const options = [...$('ai-model').options].filter(option => option.value && !option.disabled);
  if (!options.length) { $('ai-models-list').replaceChildren(el('p', 'inet-note', 'No hay modelos disponibles: revisa la conexión a internet.')); return; }
  $('ai-models-list').replaceChildren(...options.map(option => {
    const row = el('label', 'ai-model-row'), pick = el('input'), text = el('span', 'ai-model-name'), budget = option.dataset.quota && aiUsageNow && aiBudget(aiUsageNow, option.dataset.quota), percent = budget ? budget.percent : null;
    pick.type = 'radio'; pick.name = 'ai-model-pick'; pick.value = option.value; pick.checked = option.value === $('ai-model').value;
    pick.onchange = () => { $('ai-model').value = option.value; $('ai-model').dispatchEvent(new Event('change')); };
    text.append(el('b', '', option.textContent)); if (option.dataset.shared) text.append(el('small', '', 'Cuota compartida: ' + option.dataset.shared));
    const bar = el('span', 'osu-bar'), fill = el('span'), use = el('span', 'ai-model-use', percent === null ? '—' : percent + ' %'); fill.style.setProperty('width', (percent || 0) + '%'); bar.append(fill); row.dataset.level = percent >= 100 ? 'full' : percent >= 80 ? 'high' : 'ok';
    if (budget) row.title = budget.day.used + ' de ' + budget.day.limit + ' hoy · ' + budget.week.used + ' de ' + budget.week.limit + ' esta semana';
    row.append(pick, text, bar, use); return row;
  }));
}
async function renderAiLog() {
  const list = await api.aiActionsLog().catch(() => []);
  const panel = $('ai-log-panel');
  if (!list.length) { panel.replaceChildren(el('p', 'inet-note', 'La IA todavía no ha revisado ni cambiado nada en este equipo.')); return; }
  panel.replaceChildren(el('p', 'inet-note', 'Todo lo que la IA revisó o cambió en este equipo, lo más reciente primero.'), ...list.map(item => {
    const row = el('div', 'ai-log-row'); row.dataset.ok = String(!!item.ok);
    row.append(el('span', 'ai-log-time', new Date(item.time).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })), el('b', '', AI_TOOL_NAMES[item.tool] || item.tool), el('span', '', item.message === 'Revisión' ? 'Solo lectura' : String(item.message || '')));
    return row;
  }));
}
// ---- Perfiles «TI personal» y «TI empresa» ----
async function renderProfile(state) {
  state = state || await api.profileState();
  const company = state.profile === 'empresa';
  $('profile-personal').setAttribute('aria-pressed', String(!company)); $('profile-empresa').setAttribute('aria-pressed', String(company));
  $('profile-company').hidden = !company;
  const chip = (id, on, text) => { $(id).textContent = on ? text : 'Sin conectar'; $(id).dataset.tone = on ? 'ok' : 'none'; };
  chip('profile-claude-chip', state.claude, 'Conectado'); chip('profile-insideops-chip', state.insideops.connected, 'Conectado' + (state.insideops.tools ? ' · ' + state.insideops.tools + ' funciones' : ''));
  $('profile-claude-remove').hidden = !state.claude; $('profile-insideops-remove').hidden = !state.insideops.connected;
  if (document.activeElement !== $('profile-insideops-url')) $('profile-insideops-url').value = state.insideops.url || $('profile-insideops-url').value;
}
// Una acción de esta pestaña: bloquea los botones y muestra el resultado abajo.
async function profileAction(working, action, message) {
  const buttons = [...$('ai-profile-panel').querySelectorAll('button')]; for (const button of buttons) button.disabled = true;
  $('ai-dialog-message').textContent = working;
  try { await action(); await renderProfile(); await aiInit(); $('ai-dialog-message').textContent = message; }
  catch (error) { $('ai-dialog-message').textContent = cleanError(error); }
  finally { for (const button of buttons) button.disabled = false; }
}
for (const profile of ['personal', 'empresa']) $('profile-' + profile).onclick = () => {
  if (aiBusy) { $('ai-dialog-message').textContent = 'Espera a que la IA termine de responder.'; return; }
  if ($('profile-' + profile).getAttribute('aria-pressed') === 'true') return;
  void profileAction('Cambiando de perfil…', async () => { await api.profileSet(profile); aiNewChat(); }, profile === 'empresa' ? 'Perfil TI empresa activo.' : 'Perfil TI personal activo.');
};
$('profile-claude').onsubmit = event => { event.preventDefault(); const key = $('profile-claude-key').value.trim(); $('profile-claude-key').value = ''; void profileAction('Comprobando la clave…', () => api.aiSetKey('claude', key), 'Claude quedó conectado.'); };
$('profile-claude-get').onclick = () => void api.aiOpenKeyPage('claude');
$('profile-claude-remove').onclick = () => void profileAction('Quitando…', () => api.aiRemove('claude'), 'Se quitó la clave de Claude.');
$('profile-insideops').onsubmit = event => { event.preventDefault(); const token = $('profile-insideops-token').value; $('profile-insideops-token').value = ''; void profileAction('Conectando con InsideOps…', () => api.insideOpsConnect({ url: $('profile-insideops-url').value, token }), 'InsideOps quedó conectado.'); };
$('profile-insideops-remove').onclick = () => void profileAction('Quitando…', async () => { await api.insideOpsRemove(); $('profile-insideops-url').value = ''; }, 'Se quitó la conexión con InsideOps.');
// Conectar proveedores
async function openAiDialog(tab = 'chats') { try { const pull = aiView?.local?.pull; aiView = await api.aiState(); if (pull && !aiView.local.pull) aiView.local.pull = pull; } catch {} renderAiProviders(); aiTab(tab); $('ai-dialog-message').textContent = ''; $('ai-dialog').showModal(); }
// Sin claves para el usuario: solo los modelos gratis de LumaCast y la IA local. Una clave guardada
// por una versión anterior sigue funcionando y aquí solo se puede quitar.
function renderAiProviders() {
  $('ai-providers').replaceChildren(...(aiView?.providers || []).filter(provider => provider.keyless || provider.connected).map(provider => {
    const box = el('div', 'ai-provider'); box.dataset.provider = provider.id;
    const local = provider.id === 'local' ? aiView.local : null;
    const chipText = provider.keyless && !local ? 'Listo para usar' : local ? (local.running ? (local.models.length ? 'Funcionando' : 'Falta el modelo') : local.installed ? 'Cerrada' : 'No instalada') : provider.company ? 'Clave de empresa' : provider.connected ? 'Conectado' : 'Sin conectar';
    const head = el('div', 'ai-provider-head'); const chip = el('span', 'osu-chip', chipText); chip.dataset.tone = provider.connected && (!local || local.models.length) ? 'ok' : 'none';
    head.append(el('b', '', provider.name), chip);
    box.append(head, el('small', '', provider.privacy));
    const row = el('div', 'ai-provider-row');
    if (provider.keyless && !local) { box.append(row); return box; }
    if (local) {
      if (local.pull) { row.append(el('span', '', local.pull.status + '… ' + local.pull.percent + ' %')); const bar = el('div', 'osu-bar'), fill = el('span'); fill.style.setProperty('width', local.pull.percent + '%'); bar.append(fill); box.append(row, bar); return box; }
      if (!local.running) {
        const get = el('button', 'primary', local.installed ? 'Abrir IA local' : 'Descargar IA local (Ollama)'); get.type = 'button';
        get.onclick = () => aiDialogCommand(async () => { await api.aiLocalOpen(); $('ai-dialog-message').textContent = local.installed ? 'Abre «Ollama» desde el menú Inicio y vuelve a abrir esta ventana.' : 'Se abrió la página oficial de Ollama (gratis, de código abierto): descarga e instala, y vuelve a abrir esta ventana.'; });
        row.append(get, el('small', '', 'Este equipo tiene ' + local.ramGb + ' GB de RAM' + (local.ramGb < 12 ? ': se usará un modelo pequeño (más rápido, menos preciso).' : '.')));
      } else {
        const pull = el('button', local.models.length ? 'secondary' : 'primary', (local.models.length ? 'Descargar modelo recomendado' : 'Descargar modelo') + ' (' + local.recommended.id + ', ' + local.recommended.size + ')'); pull.type = 'button';
        pull.onclick = () => aiDialogCommand(async () => { void api.aiLocalPull().catch(error => { $('ai-dialog-message').textContent = cleanError(error); }); });
        row.append(pull);
        if (local.models.length) row.append(el('small', '', 'Modelos: ' + local.models.map(model => model.id).join(', ')));
      }
      box.append(row); return box;
    }
    if (provider.connected) {
      const remove = el('button', 'secondary', 'Quitar'); remove.type = 'button';
      remove.onclick = () => aiDialogCommand(async () => { aiView = await api.aiRemove(provider.id); renderAiProviders(); await aiInit(); });
      row.append(remove);
    }
    box.append(row); return box;
  }));
}
const aiDialogCommand = async action => { try { await action(); } catch (error) { $('ai-dialog-message').textContent = cleanError(error); } };
$('ai-connect-open').onclick = () => openAiDialog();
$('ai-dialog-close').onclick = () => $('ai-dialog').close();
// Uso de la IA
const aiTime = time => new Date(time).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function renderAiUsage(usage) {
  aiUsageChip(usage);
  $('ai-usage-cards').replaceChildren(...(aiView?.providers || []).map(provider => {
    const data = usage.providers[provider.id], card = el('div', 'ai-usage-card');
    card.append(el('b', '', provider.name), el('strong', '', String(data.today.requests)), el('span', '', 'solicitudes hoy · ' + aiNumber(data.today.input) + ' tokens enviados · ' + aiNumber(data.today.output) + ' recibidos'), el('span', '', 'Últimos 7 días: ' + data.week.requests + ' solicitudes · ' + aiNumber(data.week.input + data.week.output) + ' tokens'));
    const limits = data.limits;
    if (limits?.requestsLimit) {
      const used = Math.max(0, limits.requestsLimit - (limits.requestsRemaining ?? limits.requestsLimit));
      card.append(el('span', '', 'Plan gratis: quedan ' + (limits.requestsRemaining ?? '?') + ' de ' + limits.requestsLimit + ' solicitudes' + (provider.id === 'groq' ? ' del día' : '')));
      const bar = el('div', 'osu-bar'), fill = el('span'); fill.style.setProperty('width', Math.min(100, Math.round(used / limits.requestsLimit * 100)) + '%'); bar.append(fill); card.append(bar);
    } else if (provider.connected) card.append(el('span', '', provider.id === 'gemini' ? 'Google no informa el límite en sus respuestas: revísalo en Google AI Studio.' : 'Límite: según el plan gratis del proveedor.'));
    // Una línea por cuota: cada modelo la suya, o una sola para los que la comparten.
    const quotas = new Map([...$('ai-model').options].filter(option => option.dataset.quota && option.value.startsWith(provider.id + '|')).map(option => [option.dataset.quota, option.dataset.shared || option.textContent]));
    for (const [key, name] of quotas) {
      const budget = aiBudget(usage, key);
      card.append(el('span', 'ai-quota', name + ': ' + (budget.spent ? 'cupo de hoy agotado' : budget.day.used + ' de ' + budget.day.limit + ' hoy') + ' · ' + budget.week.used + ' de ' + budget.week.limit + ' esta semana'));
      const bar = el('div', 'osu-bar'), fill = el('span'); fill.style.setProperty('width', budget.percent + '%'); bar.append(fill); card.append(bar);
    }
    if (data.today.errors) card.append(el('span', '', data.today.errors + ' con error hoy'));
    return card;
  }));
  const table = (rows, head) => [...head.map(text => el('span', 'head', text)), ...rows.flat().map(text => el('span', '', text))];
  $('ai-usage-actions').replaceChildren(...table(Object.entries(usage.actions).map(([action, data]) => [action, data.tool ? data.requests + ' usos' : data.requests + ' solicitudes', aiNumber(data.input) + ' enviados', aiNumber(data.output) + ' recibidos']), ['Acción', 'Solicitudes', 'Tokens enviados', 'Tokens recibidos']));
  $('ai-usage-recent').replaceChildren(...table(usage.recent.map(item => [aiTime(item.time), (item.action || 'chat') + ' · ' + (item.model || ''), aiNumber((item.input || 0) + (item.output || 0)) + ' tokens', item.ok ? (item.ms ? (item.ms / 1000).toFixed(1).replace('.', ',') + ' s' : '') : 'error ' + (item.status || '')]), ['Hora', 'Acción y modelo', 'Tokens', 'Tiempo']));
}
$('ai-usage-open').onclick = async () => {
  if (!$('ai-usage-pop').hidden) { aiPopClose(); return; }
  try { aiView = aiView || await api.aiState(); aiUsageChip(await api.aiUsage()); $('ai-usage-pop').hidden = false; $('ai-usage-open').setAttribute('aria-expanded', 'true'); } catch (error) { aiAdd('error', cleanError(error)); }
};
$('ai-usage-all').onclick = async () => { aiPopClose(); try { renderAiUsage(await api.aiUsage()); $('ai-usage-dialog').showModal(); } catch (error) { aiAdd('error', cleanError(error)); } };
$('ai-usage-close').onclick = () => $('ai-usage-dialog').close();
$('ai-usage-clear').onclick = async () => { renderAiUsage(await api.aiUsageClear()); };
setTimeout(() => { void aiInit(); }, 1200);
$('diag-activate').onclick = () => repairCommand('diag-message', async () => { $('diag-activate').disabled = true; try { osuState = await api.osUpdatesActivate(); await openDiag(); } finally { $('diag-activate').disabled = false; } });


