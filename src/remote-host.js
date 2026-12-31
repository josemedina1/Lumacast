// Equipo del usuario: aceptar o rechazar y, al aceptar, enviar la pantalla directo al técnico.
const $ = id => document.getElementById(id);
const PROFILES = {
  auto: { fps: 30, width: 1920, hint: 'detail', keep: 'balanced', bitrate: 10e6 },
  fluid: { fps: 60, width: 1366, hint: 'motion', keep: 'maintain-framerate', bitrate: 6e6 },
  sharp: { fps: 30, width: 3840, hint: 'detail', keep: 'maintain-resolution', bitrate: 16e6 }
};
let name = '', mode = null, paused = false, peer = null, control = null, sender = null, stream = null, profile = 'auto', started = 0, lastMove = 0, pending = [], doing = '', failed = false, capturing = null, relay = null, relayed = false, lostAt = 0, retry = null, giveUp = null, full = 'off';

function paint() {
  const asking = full === 'question'; $('full-no').hidden = $('full-yes').hidden = !asking; $('pause').hidden = asking || mode !== 'control';
  if (asking) { $('bar-text').textContent = `${name} pide control total`; $('bar-detail').textContent = 'Para usar ventanas de administrador. Windows te pedirá permiso.'; return; }
  $('bar-text').textContent = `${name} ${mode === 'control' && !paused ? 'controla este equipo' : 'está viendo tu pantalla'}`;
  const seconds = Math.floor((Date.now() - started) / 1000);
  $('bar-detail').textContent = doing ? doing + '…' : full === 'asking' ? 'Acepta el permiso de Windows para dar control total' : `${full === 'on' ? 'Control total' : 'Conexión remota'} · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
async function accept(value) {
  for (const id of ['view', 'control', 'reject']) $(id).disabled = true;
  ({ mode } = await remote.ask('accept', value));
  // La pantalla se prepara mientras los equipos se encuentran: la imagen aparece antes.
  capturing = remote.ask('capture');
  started = Date.now(); $('request').hidden = true; $('bar').hidden = false; $('pause').hidden = mode !== 'control'; paint(); setInterval(paint, 1000);
}
async function tune() {
  // Por el paso de respaldo se usa menos ancho de banda, para que no se acumule retraso.
  const p = relayed ? { ...PROFILES[profile], bitrate: Math.min(3e6, PROFILES[profile].bitrate), width: Math.min(1600, PROFILES[profile].width) } : PROFILES[profile], track = stream?.getVideoTracks()[0]; if (!sender || !track) return;
  track.contentHint = p.hint; await track.applyConstraints({ frameRate: { max: p.fps } }).catch(() => {});
  const params = sender.getParameters(); if (!params.encodings?.length) return;
  Object.assign(params.encodings[0], { maxBitrate: p.bitrate, maxFramerate: p.fps, scaleResolutionDownBy: Math.max(1, (track.getSettings().width || p.width) / p.width), priority: 'high', networkPriority: 'high' });
  params.degradationPreference = p.keep; await sender.setParameters(params).catch(() => {});
}
// La llama LumaCast al aceptar y al cambiar de pantalla (con el gesto que exige Windows).
async function startCapture() {
  try {
    const next = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 60 }, cursor: 'always' }, audio: false });
    const old = stream; stream = next; failed = false; await sender?.replaceTrack(next.getVideoTracks()[0]); old?.getTracks().forEach(track => track.stop()); await tune();
  } catch (error) { console.error('Pantalla:', error.name, error.message); failed = true; say({ t: 'capture-error' }); }
}
globalThis.startCapture = startCapture;
const say = message => { if (control?.readyState === 'open') control.send(typeof message === 'string' ? message : JSON.stringify(message)); };

// Si la conexión se corta (cambio de Wi-Fi, un microcorte), se busca otro camino sin cerrar la sesión.
function lost() {
  if (lostAt) return; lostAt = Date.now(); remote.tell('link', 'lost'); doing = 'Reconectando'; paint();
  const again = () => void offer(true).catch(() => {}); again(); retry = setInterval(again, 7000); giveUp = setTimeout(() => remote.ask('end'), 45000);
}
function found() { clearTimeout(giveUp); clearInterval(retry); giveUp = retry = null; if (lostAt) { lostAt = 0; doing = ''; paint(); } remote.tell('link', 'connected'); void tune(); }
async function offer(iceRestart = false) {
  const next = await peer.createOffer({ iceRestart }); await peer.setLocalDescription(next); remote.tell('signal', { sdp: { type: 'offer', sdp: peer.localDescription.sdp } });
}
const addRelay = () => { if (relay && peer?.remoteDescription) void peer.addIceCandidate(relay).catch(() => {}); };
setInterval(async () => {
  if (peer?.connectionState !== 'connected') return; const report = await peer.getStats(); let pair; report.forEach(item => { if (item.type === 'transport') pair = report.get(item.selectedCandidatePairId); });
  const remoteSide = pair && report.get(pair.remoteCandidateId), now = !!relay && remoteSide?.port === relay.port; if (now !== relayed) { relayed = now; void tune(); }
}, 1500);

async function connect(ice) {
  peer = new RTCPeerConnection({ iceServers: ice, bundlePolicy: 'max-bundle' });
  // «datos»: órdenes y panel, en orden y sin pérdidas. «mouse»: movimientos, el más nuevo gana.
  control = peer.createDataChannel('datos'); const mouse = peer.createDataChannel('mouse', { ordered: false, maxRetransmits: 0 });
  const transceiver = peer.addTransceiver('video', { direction: 'sendonly' }); sender = transceiver.sender;
  // VP9 primero. Medido pantalla a pantalla: 180 ms, contra 900 ms de H.264, porque el compresor de algunas
  // tarjetas gráficas junta cuadros antes de entregarlos. Usa cerca de 10 ms de procesador por cuadro.
  const codecs = RTCRtpSender.getCapabilities('video').codecs, rank = codec => (/VP9/i.test(codec.mimeType) ? (/profile-id=0/.test(codec.sdpFmtpLine || '') ? 0 : 1) : /VP8/i.test(codec.mimeType) ? 2 : 3);
  try { transceiver.setCodecPreferences([...codecs].sort((a, b) => rank(a) - rank(b))); } catch { /* orden normal */ }
  control.onopen = () => { remote.tell('ready'); if (failed) say({ t: 'capture-error' }); };
  control.onmessage = event => {
    let message; try { message = JSON.parse(event.data); } catch { return; }
    if (message?.t === 'quality') { if (PROFILES[message.value]) { profile = message.value; void tune(); } return; }
    remote.tell('data', event.data);
  };
  mouse.onmessage = event => { const [order, x, y] = JSON.parse(event.data); if (order > lastMove) { lastMove = order; remote.tell('data', JSON.stringify(['m', x, y])); } };
  peer.onicecandidate = ({ candidate }) => { if (candidate) remote.tell('signal', { candidate: candidate.toJSON() }); };
  giveUp = setTimeout(() => remote.ask('end'), 45000); let wait;
  peer.onconnectionstatechange = () => { clearTimeout(wait); if (peer.connectionState === 'connected') found(); if (peer.connectionState === 'failed') lost(); if (peer.connectionState === 'disconnected') wait = setTimeout(lost, 2500); };
  await capturing; if (stream) await sender.replaceTrack(stream.getVideoTracks()[0]);
  await offer();
}
async function signal({ sdp, candidate }) {
  // Empieza con buena calidad en vez de subir de a poco.
  if (sdp?.type === 'answer') { await peer.setRemoteDescription({ type: 'answer', sdp: String(sdp.sdp).replace(/(a=fmtp:\d+ profile-id=\d[^\r\n]*)/g, '$1;x-google-start-bitrate=3000') }); addRelay(); for (const item of pending.splice(0)) await peer.addIceCandidate(item).catch(() => {}); await tune(); }
  else if (candidate) { if (peer?.remoteDescription) await peer.addIceCandidate(candidate).catch(() => {}); else pending.push(candidate); }
}
remote.on(message => {
  if (message.t === 'go') void connect(message.ice);
  else if (message.t === 'signal') void signal(message.data || {}).catch(() => {});
  else if (message.t === 'relay') { relay = { ...message.candidate, port: message.port }; addRelay(); }
  else if (message.t === 'send') say(message.text);
  else if (message.t === 'full') { full = message.state; paint(); }
  else if (message.t === 'doing') { doing = message.text; paint(); }
});
$('reject').onclick = () => remote.ask('reject'); $('view').onclick = () => accept('view'); $('control').onclick = () => accept($('full').checked ? 'full' : 'control'); $('full-yes').onclick = () => remote.ask('full', true); $('full-no').onclick = () => remote.ask('full', false); $('end').onclick = () => remote.ask('end');
$('pause').onclick = async () => { paused = await remote.ask('pause'); $('pause').textContent = paused ? 'Permitir control' : 'Pausar control'; paint(); };
void remote.ask('state').then(state => { name = state.name; $('name').textContent = state.name; if (state.tech) $('title').textContent = 'Soporte de TI quiere conectarse'; else $('sees').textContent = 'Si aceptas, verá tu pantalla y, con «Ver y controlar», podrá usar tu mouse y teclado y analizar este equipo: componentes, programas y procesos. Puedes terminar cuando quieras.'; $('from').textContent = 'ID ' + state.from.replace(/(\d{3})(?=\d)/g, '$1 '); $('code').textContent = state.code; });
// Un instante sin botones: evita aceptar por un clic que iba a otra ventana.
for (const id of ['view', 'control']) $(id).disabled = true;
setTimeout(() => { if (!mode) for (const id of ['view', 'control']) $(id).disabled = false; }, 900);
