// Ventana del técnico: conectar con una ID, ver y controlar el equipo, y el panel con su análisis.
const $ = id => document.getElementById(id);
const make = (tag, text, className) => { const element = document.createElement(tag); if (text != null) element.textContent = text; if (className) element.className = className; return element; };
const formatId = id => String(id || '').replace(/(\d{3})(?=\d)/g, '$1 ');
const gb = mb => (mb / 1024).toFixed(1).replace('.', ',') + ' GB';
const cleanError = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
let state = {}, online = new Set(), peer = null, control = null, mouse = null, pending = [], session = null, statsTimer = null, relay = null, giveUp = null, lostTimer = null, denied = false, peerId = '';

// ---- Inicio ----
function paintStart() {
  $('my-id').textContent = state.id ? formatId(state.id) : '— — —'; $('copy').disabled = !state.id;
  $('my-dot').classList.toggle('on', !!state.online); $('my-state').textContent = state.online ? 'En línea' : 'Sin conexión con LumaCast. Se reintenta solo.';
  const calling = !$('calling').hidden; $('connect').hidden = calling; $('join-title').textContent = calling ? 'Llamando al otro equipo' : 'Pega la ID que te dieron'; paintId(); $('it').hidden = calling || !!state.tech || !state.online; $('is-it').hidden = !state.tech;
  paintRecents(calling);
}
// Equipos a los que ya me conecté, con el nombre que cada uno quiera ponerles. El nombre original y la ID siguen a la vista.
let renaming = '';
const nameOf = item => item.label || item.host || formatId(item.id);
const icon = (path, label) => { const button = make('button', null, 'icon'), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), line = document.createElementNS('http://www.w3.org/2000/svg', 'path'); button.type = 'button'; button.title = label; button.setAttribute('aria-label', label); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); line.setAttribute('d', path); svg.append(line); button.append(svg); return button; };
function paintRecents(calling) {
  const list = state.recents || []; $('recents-card').hidden = !list.length; $('start').classList.toggle('has-list', !!list.length);
  if (renaming && list.some(item => item.id === renaming)) return; // El estado se renueva solo: no se borra lo que se está escribiendo.
  $('recents').replaceChildren(...list.map(item => {
    const on = online.has(item.id), row = make('div', null, 'recent'), dot = make('i', null, 'dot' + (on ? ' on' : '')), text = make('div'), acts = make('div', null, 'recent-acts'), title = make('b', nameOf(item)), id = make('small', [item.label && item.host, 'ID ' + formatId(item.id)].filter(Boolean).join(' · '), 'muted');
    row.dataset.id = item.id; dot.title = on ? 'En línea' : 'Desconectado'; title.title = nameOf(item); text.append(title, id);
    if (item.name || item.email) { const person = make('small', [item.name, item.email].filter(Boolean).join(' · '), 'muted'); person.title = person.textContent; text.append(person); }
    const go = make('button', on ? 'Conectar' : 'Desconectado', on ? 'main' : ''), edit = icon('M4 20h4L19 9l-4-4L4 16zM13 7l4 4', 'Cambiar el nombre de ' + nameOf(item)), forget = icon('M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13', 'Quitar ' + nameOf(item) + ' de la lista');
    go.type = 'button'; go.disabled = !on || calling; go.onclick = () => void connect(item.id);
    edit.onclick = () => rename(item, text, acts);
    forget.onclick = () => { if (forget.dataset.sure) return void remote.ask('forget', item.id); forget.dataset.sure = '1'; forget.replaceChildren('¿Quitar?'); setTimeout(() => { if (forget.isConnected) paintRecents(!$('calling').hidden); }, 4000); };
    acts.append(go, edit, forget); row.append(dot, text, acts); return row;
  }));
}
function rename(item, text, acts) {
  renaming = item.id; const form = make('form'), input = make('input'), row = make('div', null, 'recent-acts'), save = make('button', 'Guardar', 'main'), cancel = make('button', 'Cancelar');
  input.value = nameOf(item); input.maxLength = 60; input.placeholder = item.host || formatId(item.id); input.setAttribute('aria-label', 'Nombre para este equipo'); save.type = 'submit'; cancel.type = 'button';
  const close = () => { renaming = ''; paintStart(); document.querySelector(`.recent[data-id="${item.id}"] .icon`)?.focus(); };
  form.onsubmit = async event => { event.preventDefault(); save.disabled = true; await remote.ask('rename', { id: item.id, label: input.value }); state = await remote.ask('state'); close(); };
  input.onkeydown = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }; cancel.onclick = close;
  row.append(save, cancel); form.append(input, make('small', 'Déjalo vacío para volver al nombre original.', 'muted'), row); text.replaceChildren(form); acts.hidden = true; input.focus(); input.select();
}
async function connect(id) {
  peerId = String(id).replace(/\D/g, ''); $('call-id').textContent = formatId(peerId);
  $('start-error').textContent = ''; $('call-code').textContent = '····'; $('calling').hidden = false; paintStart();
  try { await remote.ask('connect', id); } catch (error) { stopCalling(cleanError(error)); }
}
function stopCalling(message = '') { $('calling').hidden = true; $('start-error').textContent = message; paintStart(); if (state.online) void remote.ask('status'); }
$('connect').onsubmit = event => { event.preventDefault(); void connect($('other-id').value); };
$('activate').onsubmit = event => { event.preventDefault(); $('it-error').textContent = ''; void remote.ask('activate', $('tech-code').value); $('tech-code').value = ''; };
$('cancel').onclick = () => { void remote.ask('end'); stopCalling(); };
$('copy').onclick = async () => { let done = true; try { await remote.ask('copy'); } catch { done = false; } $('copy').textContent = done ? 'ID copiada: ahora envíala' : 'No se pudo copiar'; setTimeout(() => { $('copy').textContent = 'Copiar mi ID'; }, 2500); };
// La ID se ordena sola al escribirla o pegarla, y se avisa qué falta antes de poder conectar.
const digits = () => $('other-id').value.replace(/\D/g, '');
function paintId(note = '') {
  const id = digits(), left = 9 - id.length, own = left === 0 && id === state.id, ready = left === 0 && !own;
  $('go').disabled = !ready || !state.online; $('other-id').closest('.id-field').classList.toggle('ready', ready);
  $('id-hint').textContent = note || (!state.online ? 'Este equipo no está en línea todavía.' : own ? 'Esa es la ID de este equipo. Aquí va la del otro.' : ready ? 'ID completa. Presiona Conectar.' : left < 0 ? 'Sobran números: la ID tiene 9.' : id ? (left === 1 ? 'Falta 1 número.' : `Faltan ${left} números.`) : 'La ID tiene 9 números.');
}
$('other-id').oninput = () => { const input = $('other-id'), before = input.value.slice(0, input.selectionStart).replace(/\D/g, '').length; input.value = formatId(digits()); let at = 0; for (let n = 0; at < input.value.length && n < before; at++) if (/\d/.test(input.value[at])) n++; input.setSelectionRange(at, at); $('start-error').textContent = ''; paintId(); };
$('paste').onclick = async () => { const id = await remote.ask('paste').catch(() => ''); if (!id) return paintId('Lo que copiaste no es una ID de 9 números.'); $('other-id').value = formatId(id); $('start-error').textContent = ''; paintId(); $(id === state.id ? 'other-id' : 'go').focus(); };
setInterval(() => { if (state.online && !session && document.visibilityState === 'visible') void remote.ask('status'); }, 15000);

const ENDED = { rejected: 'La otra persona rechazó la conexión.', busy: 'Ese equipo ya está en otra conexión remota.', timeout: 'La otra persona no respondió.', ended: 'La conexión terminó.', gone: 'El equipo se desconectó.' };
remote.on(message => {
  if (message.t === 'state') { const first = !state.online && message.state.online; state = message.state; paintStart(); if (first) void remote.ask('status'); }
  else if (message.t === 'tech') $('it-error').textContent = message.ok ? '' : message.error;
  else if (message.t === 'status') { online = new Set(message.online); paintStart(); }
  else if (message.t === 'calling') $('call-code').textContent = message.code;
  else if (message.t === 'call-failed') stopCalling(message.error);
  else if (message.t === 'go') begin(message);
  else if (message.t === 'relay') { relay = { ...message.candidate, port: message.port }; addRelay(); }
  else if (message.t === 'relay-denied') denied = true;
  else if (message.t === 'signal') void signal(message.data || {}).catch(() => {});
  else if (message.t === 'ended') { finish(); stopCalling(ENDED[message.reason] || ENDED.ended); }
  else if (message.t === 'fullscreen') $('full').textContent = 'Pantalla completa';
});

// ---- Conexión directa ----
function begin({ ice, mode }) {
  session = { mode, control: mode === 'control', samples: 0, facts: null, apps: [], refs: new Map(), next: 1, summary: '', digest: '' };
  remote.live(true); $('calling').hidden = true; $('start').hidden = true; $('session').hidden = false; $('session').classList.remove('no-panel'); showPanel(state.tech, false); $('wait').hidden = false; resetPanel(); paintMode();
  peer = new RTCPeerConnection({ iceServers: ice, bundlePolicy: 'max-bundle' });
  peer.onicecandidate = ({ candidate }) => { if (candidate) remote.tell('signal', { candidate: candidate.toJSON() }); };
  peer.ontrack = ({ track, receiver }) => {
    // Sin colchón de imagen: cada cuadro se muestra apenas llega.
    try { receiver.jitterBufferTarget = 0; } catch { /* versión anterior */ } try { receiver.playoutDelayHint = 0; } catch { /* no disponible */ }
    $('video').srcObject = new MediaStream([track]);
  };
  peer.ondatachannel = ({ channel }) => { if (channel.label === 'mouse') mouse = channel; else { control = channel; channel.onmessage = event => { let data; try { data = JSON.parse(event.data); } catch { return; } receive(data); }; } };
  relay = null; denied = false; waiting('Conectando con el equipo…', 'Buscando el mejor camino entre los dos equipos.'); limit();
  peer.onconnectionstatechange = () => {
    const now = peer?.connectionState; clearTimeout(lostTimer);
    if (now === 'connected') { clearTimeout(giveUp); giveUp = null; remote.tell('link', 'connected'); if ($('video').videoWidth) $('wait').hidden = true; else $('wait-text').textContent = 'Conectado. Esperando la imagen…'; }
    if (now === 'failed') lost(); if (now === 'disconnected') { waiting('Reconectando…', 'Se cortó la conexión entre los equipos. Vuelve sola en unos segundos.'); lostTimer = setTimeout(lost, 2500); }
  };
  statsTimer = setInterval(stats, 1000);
}
// Si se corta, la sesión sigue: el otro equipo busca otro camino y la imagen vuelve sola.
function waiting(title, text) { $('wait').hidden = false; $('wait').querySelector('b').textContent = title; $('wait-text').textContent = text; }
function limit() { clearTimeout(giveUp); giveUp = setTimeout(() => { void remote.ask('end'); finish(); stopCalling(denied ? 'La red bloquea la conexión directa y el respaldo llegó a su límite de hoy. Prueba desde otra red.' : 'No se pudo mantener la conexión. Revisa que los dos equipos tengan internet e intenta de nuevo.'); }, 45000); }
function lost() { if (!session) return; remote.tell('link', 'lost'); waiting('Reconectando…', 'Se cortó la conexión entre los equipos. Vuelve sola en unos segundos.'); if (!giveUp) limit(); }
const addRelay = () => { if (relay && peer?.remoteDescription) void peer.addIceCandidate(relay).catch(() => {}); };
async function signal({ sdp, candidate }) {
  if (sdp?.type === 'offer') { await peer.setRemoteDescription(sdp); addRelay(); for (const item of pending.splice(0)) await peer.addIceCandidate(item).catch(() => {}); const answer = await peer.createAnswer(); await peer.setLocalDescription(answer); remote.tell('signal', { sdp: { type: 'answer', sdp: answer.sdp } }); }
  else if (candidate) { if (peer?.remoteDescription) await peer.addIceCandidate(candidate).catch(() => {}); else pending.push(candidate); }
}
function finish() { if (session) remote.live(false); clearInterval(statsTimer); clearTimeout(giveUp); clearTimeout(lostTimer); giveUp = null; relay = null; peer?.close(); peer = control = mouse = session = null; pending = []; $('video').srcObject = null; $('session').hidden = true; $('start').hidden = false; paintStart(); }
const send = message => { if (control?.readyState === 'open') control.send(JSON.stringify(message)); };
let lastFrames = null;
async function stats() {
  if (!peer) return; let video, pair, remoteCandidate; const report = await peer.getStats().catch(() => null); if (!report || !session) return;
  report.forEach(item => { if (item.type === 'inbound-rtp' && item.kind === 'video') video = item; if (item.type === 'candidate-pair' && item.nominated && item.state === 'succeeded') pair = item; });
  report.forEach(item => { if (item.type === 'transport' && item.selectedCandidatePairId) pair = report.get(item.selectedCandidatePairId) || pair; });
  if (pair) remoteCandidate = report.get(pair.localCandidateId);
  const relayed = !!relay && !!pair && report.get(pair.remoteCandidateId)?.port === relay.port; session.relayed = relayed;
  // El camino directo terminó funcionando: se cierra el respaldo.
  session.steady = relay && !relayed && peer.connectionState === 'connected' ? (session.steady || 0) + 1 : 0; if (session.steady === 6) { relay = null; remote.tell('link', 'direct'); }
  if (!video) return; const fps = lastFrames && video.framesDecoded >= lastFrames.n ? Math.round((video.framesDecoded - lastFrames.n) / ((video.timestamp - lastFrames.t) / 1000)) : 0; lastFrames = { n: video.framesDecoded, t: video.timestamp };
  session.stats = { fps, rtt: Math.round((pair?.currentRoundTripTime || 0) * 1000), width: video.frameWidth, height: video.frameHeight, buffer: video.jitterBufferEmittedCount ? Math.round(video.jitterBufferDelay / video.jitterBufferEmittedCount * 1000) : 0, decode: video.framesDecoded ? video.totalDecodeTime / video.framesDecoded * 1000 : 0 };
  $('link-chip').textContent = `${session.stats.rtt} ms · ${fps} cuadros/s · ${relayed || remoteCandidate?.candidateType === 'relay' ? 'por servidor de paso' : 'directa'}`;
}
$('video').onresize = () => { if ($('video').videoWidth && peer?.connectionState === 'connected') $('wait').hidden = true; };
$('hang').onclick = () => { void remote.ask('end'); finish(); stopCalling(); };
$('quality').onchange = () => send({ t: 'quality', value: $('quality').value });
$('display').onchange = () => send({ t: 'display', id: $('display').value });
$('full').onclick = async () => { $('full').textContent = (await remote.ask('fullscreen')) ? 'Salir de pantalla completa' : 'Pantalla completa'; $('stage').focus(); };
// «Analizar PC»: mide el otro equipo mientras el panel está abierto. La primera vez hace la revisión completa.
function showPanel(on, ask = true) {
  $('session').classList.toggle('no-panel', !on); $('toggle-panel').setAttribute('aria-pressed', String(!!on)); if (!ask) return;
  send({ t: 'panel', on: !!on }); if (on && !session.reviewed) reviewAll();
}
function openPanel(tab) {
  if (!session.caps?.panel && !state.tech) { tell(session.caps ? 'Para analizar el equipo, la otra persona debe aceptar con «Ver y controlar».' : 'El otro equipo necesita actualizar LumaCast para poder analizarlo.'); return; }
  if ($('session').classList.contains('no-panel')) showPanel(true); if (tab) document.querySelector(`[data-tab=${tab}]`).click();
}
$('toggle-panel').onclick = () => { if ($('session').classList.contains('no-panel')) openPanel(); else showPanel(false); };
// Sin control total, el Administrador de tareas de Windows bloquearía el mouse: se muestran los procesos aquí.
$('tasks').onclick = () => { if (session.full !== 'on' && session.caps?.panel) return openPanel('apps'); combo([17, 16, 27]); };
let noteTimer = null, noteOnce = '';
function tell(text) { noteOnce = text; clearTimeout(noteTimer); noteTimer = setTimeout(() => { noteOnce = ''; paintNote(); }, 7000); paintNote(); }
function paintNote() {
  const stuck = !!session?.blocked && session.control && session.full !== 'on', asking = session?.full === 'asking'; $('stage-note').hidden = !stuck && !noteOnce;
  $('note-text').textContent = noteOnce || (asking ? 'Esperando que la otra persona acepte el permiso de Windows en su pantalla…' : 'La ventana de adelante es de administrador y Windows bloquea el mouse y el teclado. Con control total podrás usarla.');
  $('note-ask').hidden = !!noteOnce || asking || !session?.caps;
}
const askFull = () => { send({ t: 'full' }); tell('Pedido enviado: la otra persona debe presionar Permitir y aceptar el permiso de Windows.'); $('stage').focus(); };
$('full-ask').onclick = $('note-ask').onclick = askFull; for (const type of ['pointerdown', 'mousedown', 'wheel']) $('stage-note').addEventListener(type, event => event.stopPropagation());
function paintMode() { $('tasks').disabled = !session.control; $('tasks').title = session.full === 'on' ? 'Abrir el Administrador de tareas del otro equipo' : 'Ver los procesos del otro equipo'; $('full-ask').hidden = !session.control || !session.caps || session.full === 'on'; $('full-ask').disabled = session.full === 'asking'; $('full-ask').textContent = session.full === 'asking' ? 'Esperando permiso…' : 'Pedir control total'; paintNote(); $('mode-chip').textContent = session.control ? session.full === 'on' ? 'Control total' : 'Ver y controlar' : session.mode === 'control' ? 'Control en pausa' : 'Solo ver'; for (const button of document.querySelectorAll('[data-combo]')) button.disabled = !session.control; $('stage').classList.toggle('control', session.control); }

// ---- Mouse y teclado ----
const stage = $('stage'), video = $('video');
function place(event) {
  const box = video.getBoundingClientRect(), scale = Math.min(box.width / (video.videoWidth || 1), box.height / (video.videoHeight || 1)), width = video.videoWidth * scale, height = video.videoHeight * scale;
  const x = (event.clientX - box.left - (box.width - width) / 2) / width, y = (event.clientY - box.top - (box.height - height) / 2) / height;
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)), inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 };
}
let order = 0, sentMove = 0, moveTimer = null, lastPoint = null; const buttons = new Set();
function move(event) {
  if (!session?.control) return; const point = place(event); if (!point.inside && !buttons.size) return; lastPoint = point;
  const flush = () => { moveTimer = null; sentMove = performance.now(); if (mouse?.readyState === 'open') mouse.send(JSON.stringify([++order, +lastPoint.x.toFixed(5), +lastPoint.y.toFixed(5)])); };
  if (moveTimer) return; const wait = 8 - (performance.now() - sentMove); if (wait <= 0) flush(); else moveTimer = setTimeout(flush, wait);
}
stage.addEventListener('pointermove', move);
stage.addEventListener('pointerdown', event => { stage.focus(); if (!session?.control) return; const point = place(event); if (point.inside) stage.setPointerCapture(event.pointerId); });
// mousedown y mouseup avisan de cada botón por separado, aunque haya otro presionado.
stage.addEventListener('mousedown', event => { if (!session?.control || event.button > 2) return; const point = place(event); if (!point.inside) return; event.preventDefault(); syncModifiers(); buttons.add(event.button); send(['b', event.button, 1, point.x, point.y]); });
addEventListener('mouseup', event => { if (!buttons.delete(event.button)) return; const point = place(event); send(['b', event.button, 0, point.x, point.y]); });
stage.addEventListener('contextmenu', event => event.preventDefault());
stage.addEventListener('wheel', event => { if (!session?.control) return; event.preventDefault(); syncModifiers(); const point = place(event), factor = event.deltaMode === 1 ? 40 : 1.2; send(['w', event.deltaX * factor, -event.deltaY * factor, point.x, point.y]); }, { passive: false });
// Las letras viajan como texto: sale lo mismo aunque los teclados tengan otro idioma. Ctrl, Alt, Mayús y
// Windows solo se envían cuando acompañan a otra tecla o a un clic (AltGr + tecla también es texto).
const held = new Set(), sent = new Set(), MODIFIERS = { ShiftLeft: 16, ShiftRight: 16, ControlLeft: 17, ControlRight: 17, AltLeft: 18, AltRight: 18, MetaLeft: 91, MetaRight: 91 }; let alone = null;
function syncModifiers() { for (const vk of [...sent]) if (!held.has(vk)) { sent.delete(vk); send(['k', vk, 0]); } for (const vk of held) if (!sent.has(vk)) { sent.add(vk); send(['k', vk, 1]); } }
const isText = event => event.key.length === 1 && ((!event.ctrlKey && !event.altKey && !event.metaKey) || event.getModifierState('AltGraph'));
stage.addEventListener('keydown', event => {
  if (!session?.control) return; event.preventDefault(); const vk = MODIFIERS[event.code];
  if (vk) { if (!event.repeat) { held.add(vk); alone = vk; } return; }
  alone = null; if (event.key === 'Dead' || event.isComposing || !event.keyCode || event.keyCode === 229) return;
  if (isText(event)) return send(['u', event.key]);
  syncModifiers(); send(['k', event.keyCode, 1]); down.add(event.keyCode);
});
const down = new Set();
stage.addEventListener('keyup', event => {
  if (!session?.control) return; event.preventDefault(); const vk = MODIFIERS[event.code];
  if (vk) { held.delete(vk); if (sent.delete(vk)) send(['k', vk, 0]); else if (alone === vk && (vk === 18 || vk === 91)) { send(['k', vk, 1]); send(['k', vk, 0]); } alone = null; return; }
  if (down.delete(event.keyCode)) send(['k', event.keyCode, 0]);
});
function release() { held.clear(); sent.clear(); down.clear(); buttons.clear(); if (session?.control) send(['r']); }
stage.addEventListener('blur', release); addEventListener('blur', release);
for (const button of document.querySelectorAll('[data-combo]')) button.onclick = () => combo(button.dataset.combo.split(',').map(Number));
function combo(keys) { for (const vk of keys) send(['k', vk, 1]); for (const vk of [...keys].reverse()) send(['k', vk, 0]); stage.focus(); }

// ---- Panel ----
for (const tab of document.querySelectorAll('[role=tab]')) tab.onclick = () => { for (const other of document.querySelectorAll('[role=tab]')) { other.setAttribute('aria-selected', String(other === tab)); $('tab-' + other.dataset.tab).hidden = other !== tab; } };
function resetPanel() {
  $('who-host').textContent = 'Equipo remoto'; $('who-line').textContent = 'En línea'; $('who-mail').textContent = ''; $('meters').replaceChildren(); $('findings').replaceChildren(make('p', 'Midiendo el equipo…', 'muted')); $('ai').replaceChildren(make('p', 'Empieza cuando haya datos suficientes.', 'muted'));
  for (const id of ['plan', 'apps', 'startup', 'diag-result', 'log']) $(id).replaceChildren(); $('facts').replaceChildren(make('p', 'Leyendo los datos del equipo…', 'muted')); $('ai-cost').textContent = ''; $('log-wrap').hidden = true; $('ai-plan').disabled = $('ai-again').disabled = true; $('stage-note').hidden = true; $('diag').disabled = false; $('quality').value = 'auto'; tokens = 0; findingsKey = ''; noteOnce = ''; clearTimeout(noteTimer); for (const key of Object.keys(history)) delete history[key]; $('find').value = '';
}
let tokens = 0, findingsKey = '';
function act(action, button) {
  if (action.danger && button.dataset.sure !== '1') { button.dataset.sure = '1'; button.textContent = '¿Seguro? Se pierde lo no guardado'; setTimeout(() => { button.dataset.sure = ''; button.textContent = action.short || action.title; }, 4000); return Promise.resolve(false); }
  const ref = session.next++; button.disabled = true; const label = button.textContent; button.textContent = 'Aplicando…'; send({ t: 'act', ref, name: action.name, args: action.args });
  return new Promise(resolve => session.refs.set(ref, result => {
    button.textContent = result.ok ? 'Listo' : label; button.disabled = result.ok; button.title = result.message;
    const line = make('li', `${action.title}: ${result.message}`, result.ok ? '' : 'bad'); $('log').prepend(line); $('log-wrap').hidden = false; resolve(result.ok);
  }));
}
function actionButton(action) { const button = make('button', action.short || action.title); button.type = 'button'; button.title = action.hint || ''; button.disabled = !session.control; button.onclick = () => void act(action, button); return button; }
function receive(message) {
  if (!session) return;
  if (message.t === 'mode') { session.control = message.control; paintMode(); if (!message.control) { held.clear(); sent.clear(); buttons.clear(); } findingsKey = ''; return; }
  if (message.t === 'caps') { session.caps = message; return paintMode(); }
  if (message.t === 'full') { const before = session.full; session.full = message.state; if (message.state === 'on') { noteOnce = ''; } if (message.state === 'denied' && before === 'asking') tell('No se dio el permiso de administrador. Puedes seguir con el control normal.'); if (message.state === 'on' && before) tell('Control total activo: ya puedes usar las ventanas de administrador.'); return paintMode(); }
  if (message.t === 'blocked') { session.blocked = message.on; return paintNote(); }
  if (message.t === 'displays') { $('display').hidden = message.list.length < 2; $('display').replaceChildren(...message.list.map(item => new Option(`${item.name} (${item.width}×${item.height})`, item.id, false, item.id === message.current))); return; }
  if (message.t === 'who') { session.who = message.who; return paintWho(); }
  if (message.t === 'facts') { session.facts = message.facts; paintWho(); paintFacts(); return; }
  if (message.t === 'sample') { session.samples++; session.apps = message.sample.apps; paintSample(message.sample, message.review); if (session.samples >= 3 && session.facts && !session.asked && !session.reviewing) { session.asked = true; askDigest(false); } return; }
  if (message.t === 'digest') { session.digest = message.text; const done = session.onDigest; session.onDigest = null; done?.(); return; }
  if (message.t === 'result') { session.refs.get(message.ref)?.(message); session.refs.delete(message.ref); return; }
  if (message.t === 'diag') return paintDiagnosis(message.diagnosis);
  if (message.t === 'capture-error') { $('wait').hidden = false; $('wait-text').textContent = 'Windows no entregó la imagen de la pantalla (puede estar bloqueada).'; }
}
function paintWho() {
  const { who, facts } = session; if (!who) return; const label = (state.recents || []).find(item => item.id === peerId)?.label; $('who-host').textContent = label || who.host; $('who-line').textContent = ['En línea', label && who.host, who.name, facts?.os].filter(Boolean).join(' · '); $('who-mail').textContent = (who.emails || []).join(' · '); document.title = `${who.host} · Conexión remota`;
  void remote.ask('remember', { ...who, os: facts?.os || '' });
}
// Medidores con los últimos 2 minutos de cada componente.
const history = {};
function paintSample(sample, review) {
  const ram = (1 - sample.ramFree / sample.ramTotal) * 100;
  const meter = (key, name, value, detail, text) => {
    const past = history[key] = [...(history[key] || []), value].slice(-60), top = text ? Math.max(1, ...past) : 100, box = make('div', null, 'meter' + (text ? '' : value >= 90 ? ' error' : value >= 75 ? ' warn' : '')), line = make('div'), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    line.append(make('b', name), make('span', text || Math.round(value) + ' %')); svg.setAttribute('viewBox', '0 0 118 30'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `${name}: ${text || Math.round(value) + ' %'}`);
    path.setAttribute('points', past.map((item, index) => `${118 - (past.length - 1 - index) * 2},${(29 - Math.min(1, item / top) * 28).toFixed(1)}`).join(' ')); svg.append(path); box.append(line, svg, make('small', detail)); return box;
  };
  $('meters').replaceChildren(meter('cpu', 'Procesador', sample.cpu, `${sample.count} procesos`), meter('ram', 'Memoria RAM', ram, `${gb(sample.ramTotal - sample.ramFree)} de ${gb(sample.ramTotal)}`), meter('gpu', 'Gráficos', sample.gpu, `${gb(sample.vram)} de video en uso`), meter('disk', 'Disco', sample.disk, sample.paging > 300 ? 'Falta memoria: pagina al disco' : 'Tiempo ocupado'), ...(sample.net == null ? [] : [meter('net', 'Red', sample.net, 'Envía y recibe', sample.net.toFixed(1).replace('.', ',') + ' Mbps')]));
  // Se vuelve a dibujar solo si cambió qué hay que mostrar, para no mover los botones bajo el mouse.
  const key = JSON.stringify([session.control, review.findings.map(item => [item.level, item.title.replace(/\d+/g, ''), item.actions.map(action => action.title)])]);
  if (key !== findingsKey) {
    findingsKey = key;
    $('findings').replaceChildren(...(review.findings.length ? review.findings.map(item => { const box = make('div', null, 'finding ' + item.level), acts = make('div', null, 'acts'); box.append(make('b', item.title), make('p', item.text)); acts.append(...item.actions.map(actionButton)); if (item.actions.length) box.append(acts); return box; }) : [make('p', 'No hay nada saturado ni fuera de lo normal.', 'muted')]));
  } else [...$('findings').querySelectorAll('.finding')].forEach((box, index) => { box.children[0].textContent = review.findings[index].title; box.children[1].textContent = review.findings[index].text; });
  paintApps();
}
function paintApps() {
  if ($('tab-apps').hidden || $('apps').matches(':hover')) return; const key = $('sort').value, find = $('find').value.trim().toLowerCase();
  const list = [...session.apps].filter(app => !find || (app.label + ' ' + app.name).toLowerCase().includes(find)).sort((a, b) => b[key] - a[key]);
  $('apps-count').textContent = find ? `${list.length} programas coinciden` : 'Los que más usan el equipo. Se actualiza cada 2 segundos.';
  $('apps').replaceChildren(...list.slice(0, 45).map(app => {
    const row = make('tr'), name = make('td', app.label + (app.n > 1 ? ` (${app.n})` : '')), last = make('td'), cell = (text, hot) => make('td', text, hot ? 'hot' : ''); name.title = app.name;
    row.append(name, cell(app.ram >= 1024 ? gb(app.ram) : Math.round(app.ram) + ' MB', app.ram >= 1500), cell(Math.round(app.cpu) + ' %', app.cpu >= 20), cell(Math.round(app.gpu) + ' %', app.gpu >= 40), cell(app.io >= 0.05 ? app.io.toFixed(1).replace('.', ',') + ' MB/s' : '0', app.io >= 20), last);
    if (app.closable) {
      const button = make('button', '⋯'); button.title = 'Opciones de ' + app.label; button.setAttribute('aria-label', button.title); button.disabled = !session.control;
      button.onclick = () => { if (row.nextSibling?.dataset?.options) return row.nextSibling.remove(); const tr = make('tr'), all = make('td'), acts = make('div', null, 'acts'), args = { programa: app.name }; all.colSpan = 6; acts.append(actionButton({ name: 'cerrar', args, title: 'Cerrar ' + app.label, short: 'Cerrar' }), actionButton({ name: 'priorizar', args, title: 'Dar prioridad a ' + app.label, short: 'Dar prioridad' }), actionButton({ name: 'forzar_cierre', args, title: 'Forzar el cierre de ' + app.label, short: 'Forzar cierre', danger: true })); all.append(acts); tr.append(all); tr.dataset.options = '1'; row.after(tr); };
      last.append(button);
    }
    return row;
  }));
}
$('find').oninput = paintApps;
$('sort').onchange = paintApps; document.querySelector('[data-tab=apps]').addEventListener('click', () => session && paintApps());
$('normal').onclick = event => void act({ name: 'prioridad_normal', args: {}, title: 'Volver las prioridades a normal' }, event.currentTarget).then(() => setTimeout(() => { $('normal').disabled = false; $('normal').textContent = 'Prioridades normales'; }, 1500));
function paintFacts() {
  const f = session.facts, list = value => (Array.isArray(value) ? value : value == null ? [] : [value]), rows = [];
  const add = (name, value) => { if (value) rows.push(make('dt', name), make('dd', value)); };
  add('Equipo', [f.maker, f.model].filter(Boolean).join(' ')); add('N.º de serie', f.serial); add('Windows', [f.os, f.build && 'compilación ' + f.build].filter(Boolean).join(' · ')); add('Dominio', f.domain); add('IP', list(f.ip).join(' · ')); add('Procesador', f.cpuName && `${f.cpuName} · ${f.cores} núcleos, ${f.threads} hilos`);
  add('Memoria', f.ramInstalled && `${gb(f.ramInstalled)} · ${list(f.ramModules).length} de ${f.ramSlots || '?'} ranuras`); add('Gráficos', list(f.gpus).join(' · ')); add('Discos', list(f.disks).map(disk => `${disk.name} (${disk.media}, ${gb(disk.size)}, ${disk.health === 'Healthy' ? 'sano' : disk.health})`).join(' · ')); add('Espacio', list(f.volumes).map(volume => `${volume.letter}: ${gb(volume.free)} libres de ${gb(volume.size)}`).join(' · '));
  add('Encendido', f.uptimeDays != null && `hace ${String(f.uptimeDays).replace('.', ',')} días`); add('Energía', { saver: 'Economizador', high: 'Alto rendimiento', balanced: 'Equilibrado' }[f.powerPlan]); add('Batería', f.battery != null && f.battery + ' %'); add('Usuario', session.who?.login);
  $('facts').replaceChildren(...(rows.length ? rows : [make('p', 'Windows no entregó los datos del equipo.', 'muted')]));
  $('startup').replaceChildren(...list(f.startup).map(item => { const row = make('div', null, 'item'); row.append(make('span', item.name + (item.enabled ? '' : ' (desactivado)'))); if (item.enabled && item.mine) row.append(actionButton({ name: 'desactivar_inicio', args: { nombre: item.name }, title: `Quitar «${item.name}» del inicio`, short: 'Quitar' })); return row; }));
}
function reviewAll() { session.reviewed = session.reviewing = true; $('diag').disabled = true; $('diag-result').replaceChildren(make('p', 'Revisando el equipo (cerca de 1 minuto)…', 'muted')); send({ t: 'diag' }); }
$('diag').onclick = reviewAll;
const STATUS = { error: 'Problema', warn: 'Atención', ok: 'Bien', info: 'Información' };
function paintDiagnosis(result) {
  session.reviewing = false; session.asked = true; $('diag').disabled = false;
  if (!result || result.error) $('diag-result').replaceChildren(make('p', result?.error || 'El diagnóstico no entregó datos.', 'muted'));
  else {
    const order = { error: 0, warn: 1 }, items = [...result.categories].sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2)).map(category => {
      const box = make('details', null, 'area ' + category.status), head = make('summary'), list = make('dl'); box.open = category.status === 'error' || category.status === 'warn';
      head.append(make('b', category.title), make('span', STATUS[category.status] || 'Sin datos')); box.append(head, ...category.findings.map(item => make('p', item.text, 'note ' + item.level)));
      list.append(...category.facts.flatMap(([name, value]) => [make('dt', name), make('dd', value)])); if (list.children.length) box.append(list); return box;
    });
    $('diag-result').replaceChildren(make('p', result.title), ...items);
  }
  askDigest(true);
}

// ---- IA: una consulta para explicar y otra, solo si se pide, para elegir soluciones ----
function askDigest(force) { session.onDigest = () => void analyze(force); send({ t: 'digest' }); }
const cost = result => { tokens += result.cached ? 0 : result.tokens || 0; $('ai-cost').textContent = `${tokens ? `Uso de IA en esta sesión: ${tokens} tokens` : 'Sin gasto de IA: análisis guardado de hace poco'} · ${result.model}`; };
async function analyze(force) {
  const current = session; $('ai').replaceChildren(make('p', 'Analizando…', 'muted')); $('ai-again').disabled = $('ai-plan').disabled = true;
  try {
    const result = await remote.ask('analyze', { digest: current.digest, force }); if (session !== current) return;
    current.summary = result.summary; const parts = [make('p', result.summary)];
    if (result.tips.length) { const list = make('ul'); list.append(...result.tips.map(tip => make('li', tip))); parts.push(list); }
    $('ai').replaceChildren(...parts); cost(result);
  } catch (error) { if (session !== current) return; $('ai').replaceChildren(make('p', cleanError(error), 'error')); }
  $('ai-again').disabled = $('ai-plan').disabled = false;
}
$('ai-again').onclick = () => askDigest(true);
$('ai-plan').onclick = () => { $('ai-plan').disabled = true; $('plan').replaceChildren(make('p', 'Buscando la mejor solución…', 'muted')); session.onDigest = () => void plan(); send({ t: 'digest' }); };
async function plan() {
  const current = session;
  try {
    const result = await remote.ask('plan', { digest: current.digest, summary: current.summary, state: { apps: current.apps, startup: current.facts?.startup } }); if (session !== current) return; cost(result);
    const steps = result.steps.map(step => { const box = make('div', null, 'step'), acts = make('div', null, 'acts'), button = actionButton({ ...step, short: 'Aplicar' }); box.append(make('b', step.title), make('p', step.reason || step.hint)); acts.append(button); box.append(acts); return { box, button, step }; });
    const all = make('button', 'Aplicar todo', 'main'); all.disabled = !current.control;
    all.onclick = async () => { all.disabled = true; for (const { step, button } of steps) if (!button.disabled) await act(step, button); all.textContent = 'Terminado'; };
    $('plan').replaceChildren(...(steps.length ? [...steps.map(item => item.box), ...(steps.length > 1 ? [all] : [])] : [make('p', 'Ninguna acción de LumaCast ataca esta causa. Sigue las recomendaciones de arriba.', 'muted')]));
  } catch (error) { if (session === current) $('plan').replaceChildren(make('p', cleanError(error), 'error')); }
  $('ai-plan').disabled = false;
}
void remote.ask('state').then(value => { state = value; paintStart(); if (state.online) void remote.ask('status'); });
