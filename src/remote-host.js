// Equipo del usuario: aceptar o rechazar y, al aceptar, enviar la pantalla directo al técnico.
const $ = id => document.getElementById(id);
const PROFILES = {
  auto: { fps: 30, width: 1920, hint: 'detail', keep: 'balanced', bitrate: 10e6 },
  fluid: { fps: 60, width: 1366, hint: 'motion', keep: 'maintain-framerate', bitrate: 6e6 },
  sharp: { fps: 30, width: 3840, hint: 'detail', keep: 'maintain-resolution', bitrate: 16e6 }
};
let name = '', mode = null, paused = false, peer = null, control = null, sender = null, stream = null, profile = 'auto', started = 0, lastMove = 0, pending = [], doing = '', failed = false, capturing = null;

function paint() {
  $('bar-text').textContent = `${name} ${mode === 'control' && !paused ? 'controla este equipo' : 'está viendo tu pantalla'}`;
  const seconds = Math.floor((Date.now() - started) / 1000);
  $('bar-detail').textContent = doing ? doing + '…' : `Conexión remota · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
async function accept(value) {
  for (const id of ['view', 'control', 'reject']) $(id).disabled = true;
  ({ mode } = await remote.ask('accept', value));
  // La pantalla se prepara mientras los equipos se encuentran: la imagen aparece antes.
  capturing = remote.ask('capture');
  started = Date.now(); $('request').hidden = true; $('bar').hidden = false; $('pause').hidden = mode !== 'control'; paint(); setInterval(paint, 1000);
}
async function tune() {
  const p = PROFILES[profile], track = stream?.getVideoTracks()[0]; if (!sender || !track) return;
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
  let lost; peer.onconnectionstatechange = () => { clearTimeout(lost); if (peer.connectionState === 'failed') void remote.ask('end'); if (peer.connectionState === 'disconnected') lost = setTimeout(() => remote.ask('end'), 20000); };
  await capturing; if (stream) await sender.replaceTrack(stream.getVideoTracks()[0]);
  const offer = await peer.createOffer();
  await peer.setLocalDescription(offer); remote.tell('signal', { sdp: { type: 'offer', sdp: peer.localDescription.sdp } });
}
async function signal({ sdp, candidate }) {
  // Empieza con buena calidad en vez de subir de a poco.
  if (sdp?.type === 'answer') { await peer.setRemoteDescription({ type: 'answer', sdp: String(sdp.sdp).replace(/(a=fmtp:\d+ profile-id=\d[^\r\n]*)/g, '$1;x-google-start-bitrate=6000') }); for (const item of pending.splice(0)) await peer.addIceCandidate(item).catch(() => {}); await tune(); }
  else if (candidate) { if (peer?.remoteDescription) await peer.addIceCandidate(candidate).catch(() => {}); else pending.push(candidate); }
}
remote.on(message => {
  if (message.t === 'go') void connect(message.ice);
  else if (message.t === 'signal') void signal(message.data || {}).catch(() => {});
  else if (message.t === 'send') say(message.text);
  else if (message.t === 'doing') { doing = message.text; paint(); }
});
$('reject').onclick = () => remote.ask('reject'); $('view').onclick = () => accept('view'); $('control').onclick = () => accept('control'); $('end').onclick = () => remote.ask('end');
$('pause').onclick = async () => { paused = await remote.ask('pause'); $('pause').textContent = paused ? 'Permitir control' : 'Pausar control'; paint(); };
void remote.ask('state').then(state => { name = state.name; $('name').textContent = state.name; $('from').textContent = 'ID ' + state.from.replace(/(\d{3})(?=\d)/g, '$1 '); $('code').textContent = state.code; });
// Un instante sin botones: evita aceptar por un clic que iba a otra ventana.
for (const id of ['view', 'control']) $(id).disabled = true;
setTimeout(() => { if (!mode) for (const id of ['view', 'control']) $(id).disabled = false; }, 900);
