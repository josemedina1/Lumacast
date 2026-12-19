// Barra flotante: muestra red y clima en vivo y despliega el menú de burbujas.
const api = window.lumaWidget;
const $ = id => document.getElementById(id);
const stage = $('stage'), bar = $('bar'), bubbles = $('bubbles');
const tools = [...bubbles.querySelectorAll('.bubble')];
const dockEnd = $('dock-end'), logo = $('logo');
const HINT = 'LumaCast: clic izquierdo, herramientas; clic derecho, más opciones; doble clic, abrir LumaCast';
let open = false, busy = false, docked = false, editing = false, state = { role: 'sender', sending: false, update: null };
const DOCK_HINT = 'Menú fijado arriba · Arrástralo para moverlo por el borde o soltarlo en otro lugar · Doble clic: abrir LumaCast';

function speed(value) { return !Number.isFinite(value) ? '--' : value >= 10 ? value.toFixed(0) : value >= 1 ? value.toFixed(1) : value.toFixed(2); }
function renderNetwork(net) {
  if (!net) return;
  const icon = $('net-icon');
  icon.classList.toggle('is-wired', net.kind === 'ethernet');
  icon.classList.toggle('is-offline', net.kind === 'none');
  icon.dataset.level = net.kind !== 'wifi' ? '3' : net.signal == null ? '2' : net.signal >= 70 ? '3' : net.signal >= 40 ? '2' : '1';
  $('net-ping').textContent = net.kind === 'none' ? 'Sin red' : Number.isFinite(net.ping) ? `${net.ping} ms` : '-- ms';
  $('net-down').textContent = net.kind === 'none' ? '' : `↓ ${speed(net.down)} MB/s`;
  const kind = net.kind === 'wifi' ? (net.signal != null ? `Wi-Fi ${net.signal}%` : 'Wi-Fi') : net.kind === 'ethernet' ? 'Cable' : 'Desconectado';
  $('net-detail').textContent = net.kind === 'none' ? kind : `↑ ${speed(net.up)} MB/s · ${kind}`;
  bar.dataset.ping = Number.isFinite(net.ping) ? net.ping : '';
}
function renderWeather(weather) {
  if (!weather) return;
  $('weather-icon').dataset.icon = weather.icon || 'cloud';
  $('weather-temp').textContent = weather.ok ? `${weather.temperature}°` : '--°';
  $('weather-text').textContent = weather.text || 'Clima';
  const credited = weather.ok && weather.provider === 'OpenWeather';
  $('weather-city').textContent = weather.ok ? (weather.city || 'Tu ubicación') + (credited ? ' · OpenWeather' : weather.source === 'network' ? ' · aprox.' : '') : (weather.city || 'Sin datos');
  // Atribución obligatoria del plan gratuito de OpenWeather: en la barra y como enlace al abrir las herramientas.
  $('weather-credit').hidden = !credited;
  const details = weather.ok ? [
    `${weather.temperature}° ${weather.text}` + (Number.isFinite(weather.feelsLike) ? ` · sensación ${weather.feelsLike}°` : ''),
    [Number.isFinite(weather.humidity) ? `Humedad ${weather.humidity}%` : '', weather.wind ? `Viento ${weather.wind.speed} km/h ${weather.wind.direction}`.trim() : '', Number.isFinite(weather.rain) ? `Lluvia ${weather.rain}%` : ''].filter(Boolean).join(' · '),
    weather.provider ? `Datos: ${weather.provider}` + (weather.note ? ` (${weather.note})` : '') : ''
  ].filter(Boolean).join('\n') : '';
  $('weather-city').closest('.cell').title = details;
}
function renderTheme() {
  const next = LumaTheme.get() === 'light' ? 'dark' : 'light';
  $('tool-theme').dataset.next = next;
  $('tool-theme-label').textContent = next === 'light' ? 'Tema claro' : 'Tema oscuro';
}
// Avatar flotante junto a un costado: el menú no lo mueve; las burbujas se abren en abanico hacia
// el lado libre. orbX: posición del avatar en la ventana (160 = centro, abanico normal hacia arriba).
// Menús del avatar: clic izquierdo = herramientas; clic derecho = configuración.
// «Inicio» (la opción principal, al centro) abre LumaCast en su pantalla de inicio.
const MENU_SETS = { tools: ['tool-cast', 'tool-net', 'tool-home', 'tool-vpn'], settings: ['tool-theme', 'tool-update', 'tool-weather', 'tool-menu'] };
const ALL_BUBBLES = ['tool-cast', 'tool-net', 'tool-home', 'tool-vpn', 'tool-menu', 'tool-theme', 'tool-update', 'tool-weather'];
let menuSet = 'tools', lastOrbX = null;
// Abanico de burbujas alrededor del avatar (orbX: dónde está en la ventana; 160 = centro).
// Siempre separadas por igual (nunca se tocan) y enteras dentro de la ventana de 320 × 232:
// se prueba un radio y se gira hacia el lado libre hasta que todas caben.
function placeBubbles(orbX = lastOrbX) {
  lastOrbX = Number.isFinite(orbX) ? orbX : null;
  const center = lastOrbX ?? 160;
  stage.style.setProperty('--ox', center + 'px');
  const ids = MENU_SETS[menuSet] || MENU_SETS.tools;
  for (const id of ALL_BUBBLES) {
    $(id).classList.toggle('off-set', !ids.includes(id));
    for (const name of ['--x', '--b', '--r']) $(id).style.removeProperty(name);
  }
  const side = Math.abs(center - 160) > 6, toLeft = center > 160, n = ids.length;
  stage.classList.toggle('side-fan', side);
  // Centro de cada burbuja medido desde el borde del contenedor (el avatar queda 20 px más allá).
  // «Inicio» e «Ir a LumaCast» son más grandes (54 px, con margen) que las demás (44 px).
  const big = id => id === 'tool-menu' || id === 'tool-home';
  const half = id => big(id) ? 30 : 22;
  // Atribución obligatoria de OpenWeather (arriba al centro si flota; sobre la barra a la derecha
  // en la barra de tareas): ninguna burbuja la tapa.
  const zone = stage.classList.contains('floating') ? { x0: 55, x1: 265, c0: 148, c1: 178 } : { x0: 100, x1: 318, c0: 0, c1: 29 };
  const credit = p => p.x + half(p.id) > zone.x0 && p.x - half(p.id) < zone.x1 && p.cy + half(p.id) > zone.c0 && p.cy - half(p.id) < zone.c1;
  const fits = p => p.x - half(p.id) >= 5 && p.x + half(p.id) <= 315 && p.cy - half(p.id) >= -36 && p.cy + half(p.id) <= 156 && !credit(p);
  const deg = Math.PI / 180;
  let best = null;
  for (const radius of [86, 98, 110, 122, 134, 148]) {
    // Separación mínima de 62 px entre centros: las burbujas nunca se tocan.
    const step = Math.max(2 * Math.asin(31 / radius) / deg, n <= 2 ? 52 : 0);
    const span = step * (n - 1);
    const turns = [];
    for (let t = 0; t <= 180; t += 2) side ? turns.push(toLeft ? t : -t) : turns.push(t, -t);
    for (const turn of turns) {
      const from = 90 + turn + span / 2;
      const points = ids.map((id, i) => { const a = from - step * i; return { id, a, x: center + radius * Math.cos(a * deg), cy: -20 + radius * Math.sin(a * deg) }; });
      if (points.every(fits)) { best = points; break; }
      if (!best && radius === 148 && turn === 0) best = points; // respaldo (no debería usarse)
    }
    if (best && best.every(fits)) break;
  }
  for (const p of best || []) {
    $(p.id).style.setProperty('--x', Math.round(p.x) + 'px');
    $(p.id).style.setProperty('--b', Math.round(p.cy - (big(p.id) ? 27 : 22)) + 'px');
    $(p.id).style.setProperty('--r', Math.round((90 - p.a) * 0.55) + 'deg');
  }
  for (const tool of tools) tool.tabIndex = open && ids.includes(tool.id) ? 0 : -1;
}
function renderVpnProgress(value) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
  $('tool-vpn-pct').textContent = pct + '%';
  $('tool-vpn').style.setProperty('--pct', pct);
}
function renderTools() {
  const sender = state.role !== 'receiver';
  $('tool-cast').classList.toggle('is-stop', sender && state.sending);
  $('tool-cast-label').textContent = !sender ? 'Solo en emisor' : state.sending ? 'Detener' : docked ? 'Transmitir' : 'Transmitir pantalla';
  $('tool-cast').disabled = !sender;
  $('tool-cast').setAttribute('aria-label', !sender ? 'Transmitir (solo en el notebook emisor)' : state.sending ? 'Detener la transmisión' : 'Transmitir pantalla');
  // VPN conectada: burbuja verde; al pasar el mouse se pone roja y ofrece desconectar.
  // Conectando o desconectando: anillo de carga en la burbuja y alrededor del avatar.
  const vpnBusy = state.vpnBusy || '';
  $('tool-vpn').classList.toggle('is-busy', !!vpnBusy);
  $('tool-vpn').dataset.kind = vpnBusy;
  stage.classList.toggle('vpn-busy', !!vpnBusy);
  stage.dataset.vpnKind = vpnBusy;
  $('tool-vpn').classList.toggle('is-on', !!state.vpn && !vpnBusy);
  // En la fila fijada arriba no cabe un texto largo: ahí queda «VPN» (verde/roja) con aviso al pasar el mouse.
  $('tool-vpn-label').textContent = vpnBusy && !docked ? (vpnBusy === 'disconnect' ? 'Desconectando…' : 'Conectando…') : state.vpn && !docked ? 'Desconectar VPN' : docked ? 'VPN' : 'Conectar VPN';
  $('tool-vpn').title = vpnBusy ? (vpnBusy === 'disconnect' ? 'Desconectando la VPN…' : 'Conectando la VPN…') : state.vpn ? 'Desconectar VPN' : '';
  $('tool-vpn').setAttribute('aria-label', vpnBusy ? $('tool-vpn').title : state.vpn ? 'VPN conectada: desconectar' : 'Conectar la VPN');
  $('tool-menu').setAttribute('aria-label', 'Ir a LumaCast');
  $('tool-home').setAttribute('aria-label', 'Inicio de LumaCast');
  $('tool-menu').querySelector('.bubble-label').textContent = docked ? 'Menú' : 'Ir a LumaCast';
  $('tool-theme').setAttribute('aria-label', $('tool-theme-label').textContent);
  $('tool-update').classList.toggle('has-update', !!state.update);
  $('tool-update-label').textContent = state.update ? 'Actualización disponible' : 'Buscar actualización';
  $('tool-update').setAttribute('aria-label', state.update ? `Actualizar a la versión ${state.update}` : 'Buscar actualizaciones');
  $('bar-dot').hidden = !state.update;
  $('bar-dot').title = state.update ? `Actualización disponible: LumaCast ${state.update}` : '';
  renderTheme();
}
// Menú fijado arriba: las herramientas quedan en fila, siempre a la vista.
function setDocked(value) {
  value = !!value;
  if (value === docked) return;
  docked = value;
  stage.classList.remove('near-top');
  if (docked) { open = false; stage.classList.remove('open', 'bloom', 'flip'); }
  else setEditing(false);
  stage.classList.toggle('docked', docked);
  renderTools();
  dockEnd.hidden = !docked;
  bubbles.setAttribute('aria-hidden', String(!docked && !open));
  for (const tool of tools) tool.tabIndex = docked ? 0 : -1;
  bar.setAttribute('aria-expanded', String(docked));
  // Sin «title»: la ayuda al pasar el mouse va en etiquetas propias (no parpadea).
  bar.removeAttribute('title');
  bar.setAttribute('aria-label', docked ? DOCK_HINT : HINT);
  if (docked) { stage.classList.remove('dock-in'); void stage.offsetWidth; stage.classList.add('dock-in'); }
}
// Editar: modo para ordenar y añadir herramientas (por ahora muestra el espacio «Añadir»).
function setEditing(value) {
  editing = !!value && docked;
  stage.classList.toggle('editing', editing);
  $('dock-edit').setAttribute('aria-pressed', String(editing));
  $('dock-edit-label').textContent = editing ? 'Listo' : 'Editar';
  $('tool-add').tabIndex = editing ? 0 : -1;
}
// Círculo durante el arrastre: el avatar se inclina con la velocidad, el círculo se estira en la
// dirección del movimiento y se ilumina en la zona superior (al soltar se fija el menú arriba).
function renderDrag(drag) {
  const vx = drag.vx || 0, vy = drag.vy || 0;
  const tilt = Math.max(-28, Math.min(28, vx * 1.6));
  const stretch = Math.min(0.22, Math.hypot(vx, vy) / 120);
  stage.style.setProperty('--tilt', tilt + 'deg');
  stage.style.setProperty('--stretch-angle', Math.atan2(vy, vx) + 'rad');
  stage.style.setProperty('--stretch', String(1 + stretch));
  stage.style.setProperty('--squash', String(1 - stretch * 0.6));
  stage.classList.toggle('near-top', !!drag.nearTop);
  setShaking(drag.shake > 0);
}
// Sacudidas: el avatar reclama con un globo de texto mientras lo sacuden y, si fueron más de 3 s
// seguidos, al soltarlo queda mareado (parpadea rápido, se tambalea y le giran estrellas).
// (el globo de texto lo muestra el proceso principal en una ventana aparte, sin mover la barra).
function setShaking(value) { stage.classList.toggle('shaking', !!value); }
function dizzy() {
  stage.classList.remove('dizzy'); void stage.offsetWidth; stage.classList.add('dizzy');
  // Parpadeos rápidos, como quien se recupera de un mareo.
  for (let i = 0; i < 6; i++) setTimeout(() => { logo.classList.add('blink'); setTimeout(() => logo.classList.remove('blink'), 110); }, 150 + i * 330);
  clearTimeout(dizzy.timer); dizzy.timer = setTimeout(() => stage.classList.remove('dizzy'), 2400);
}
// Lanzada contra un costado: vuela y queda pegada como chicle (left/right); null al despegarse.
function setStuck(side) {
  stage.classList.remove('stuck', 'stuck-left', 'stuck-right', 'flying');
  if (side) stage.classList.add('stuck', 'stuck-' + side);
}
function resetDrag() {
  setShaking(false);
  stage.classList.remove('dragging', 'near-top');
  for (const name of ['--tilt', '--stretch-angle', '--stretch', '--squash']) stage.style.removeProperty(name);
}
// Entrada al minimizar LumaCast: la barra emerge desde el avatar.
function emerge() { stage.classList.remove('emerge'); void stage.offsetWidth; stage.classList.add('emerge'); setTimeout(() => stage.classList.remove('emerge'), 900); }
function apply(data = {}) {
  // Arrastre, vuelo, entrada o un aviso: el avatar se anima (si no, queda quieto para ahorrar).
  if (data.drag || data.flying || data.emerge || data.expanded || data.vpnProgress != null) window.LumaMotion?.wake();
  if ('docked' in data) setDocked(data.docked);
  if (data.drag && dragging) renderDrag(data.drag);
  if (data.flying) { setStuck(null); stage.classList.add('flying'); }
  if ('stuck' in data) setStuck(data.stuck);
  if (data.dizzy) dizzy();
  if (data.emerge) emerge();
  // Fondo de la pantalla detrás de la barra: claro, oscuro o mixto (lo decide el proceso principal).
  if (data.backdrop) stage.dataset.backdrop = data.backdrop;
  // Fuera de la barra de tareas (y sin fijar arriba) se muestra solo el avatar en su círculo.
  if ('floating' in data) stage.classList.toggle('floating', !!data.floating && !docked);
  if ('orbX' in data) placeBubbles(data.orbX);
  if ('flip' in data) stage.classList.toggle('flip', !!data.flip);
  if (data.look) lookAt(data.look);
  // Porcentaje de la VPN (cada 150 ms mientras conecta): solo el número y el arco de la burbuja.
  if ('vpnProgress' in data) renderVpnProgress(data.vpnProgress);
  if ('role' in data || 'sending' in data || 'update' in data || 'vpn' in data || 'vpnBusy' in data) { state = { ...state, ...data }; renderTools(); }
  if (data.network) renderNetwork(data.network);
  if (data.weather) renderWeather(data.weather);
}

const frames = (count = 1) => new Promise(resolve => { const step = () => (count-- > 0 ? requestAnimationFrame(step) : resolve()); step(); });
// Al crecer o encoger la ventana, Windows muestra un instante la imagen anterior en la nueva
// posición (el avatar «saltaba» hacia arriba). Se cambia de tamaño con el contenido invisible y se
// muestra ya acomodado: así el avatar no se mueve de su lugar.
async function resizeQuietly(change) {
  stage.classList.add('swapping');
  await frames(2);
  try { return await change(); }
  finally { await frames(2); stage.classList.remove('swapping'); }
}
async function setOpen(value, { focus = false } = {}) {
  if (busy || value === open || (value && docked)) return;
  busy = true;
  try {
    if (value) {
      await resizeQuietly(async () => {
        const layout = await api.expand();
        // Cerca del borde superior las burbujas se despliegan bajo la barra.
        stage.classList.toggle('flip', !!layout?.flip);
        open = true; renderTools();
        stage.classList.add('open');
      });
      // Floritura: un destello sale del avatar y las burbujas brotan una tras otra en abanico.
      await frames(1);
      stage.classList.add('bloom');
      bubbles.setAttribute('aria-hidden', 'false'); bar.setAttribute('aria-expanded', 'true');
      placeBubbles();
      if (focus) setTimeout(() => $('tool-menu').focus(), 120);
    } else {
      open = false; stage.classList.remove('bloom');
      bubbles.setAttribute('aria-hidden', 'true'); bar.setAttribute('aria-expanded', 'false');
      for (const tool of tools) tool.tabIndex = -1;
      // Las burbujas vuelven al avatar en orden inverso antes de encoger la ventana.
      await new Promise(resolve => setTimeout(resolve, 300));
      if (!open) await resizeQuietly(async () => { await api.collapse(); stage.classList.remove('open', 'flip'); });
    }
    bar.setAttribute('aria-expanded', String(open));
  } finally { busy = false; }
}
async function run(command) {
  // Conectar o desconectar la VPN: el menú queda abierto para ver la carga en la burbuja.
  if (!docked && command !== 'vpn-connect' && command !== 'vpn-disconnect') await setOpen(false);
  await api.command(command);
}

// Clic: burbujas (con una breve espera para distinguirlo del doble clic). Doble clic: abre
// LumaCast. Mantener el clic y mover: arrastra la barra a cualquier lugar de la pantalla.
let clickTimer = null, press = null, dragging = false, menuDragging = false, suppressClick = false;
// Abre el menú pedido; si ya está abierto ese menú, lo cierra; si está abierto el otro, lo cambia.
async function toggleMenu(set, options = {}) {
  if (docked) return;
  if (open && menuSet === set) { void setOpen(false); return; }
  if (open) {
    menuSet = set; stage.classList.remove('bloom'); placeBubbles(); await frames(1); stage.classList.add('bloom');
    return;
  }
  menuSet = set; placeBubbles();
  await setOpen(true, options);
}
bar.addEventListener('click', event => {
  if (suppressClick) { suppressClick = false; return; }
  if (docked) return;
  if (event.detail === 0) { void toggleMenu('tools', { focus: true }); return; }
  if (event.detail > 1) return;
  // Clic sostenido (sin moverlo): no abre ni cierra el menú.
  if (pressedFor > 450) return;
  clearTimeout(clickTimer);
  clickTimer = setTimeout(() => { void toggleMenu('tools'); }, 240);
});
bar.addEventListener('contextmenu', event => {
  event.preventDefault();
  if (docked || dragging) return;
  clearTimeout(clickTimer);
  void toggleMenu('settings');
});
let pressedFor = 0;
bar.addEventListener('dblclick', () => { clearTimeout(clickTimer); void run('menu'); });
bar.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  press = { x: event.clientX, y: event.clientY, id: event.pointerId, at: performance.now() };
  bar.setPointerCapture(event.pointerId);
});
bar.addEventListener('pointermove', event => {
  if (!press || dragging || event.pointerId !== press.id) return;
  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) return;
  // Con el menú abierto (avatar flotante) se mueve todo junto y el menú sigue abierto.
  if (open && stage.classList.contains('floating')) {
    dragging = true; menuDragging = true; clearTimeout(clickTimer); stage.classList.add('menu-drag');
    void api.dragStart().then(() => requestAnimationFrame(dragFrame));
    return;
  }
  dragging = true; clearTimeout(clickTimer); stage.classList.remove('landed', 'emerge', 'dizzy'); setStuck(null); stage.classList.add('dragging');
  // Con el menú de burbujas abierto también se arrastra: se cierra al instante y queda el círculo.
  if (open) {
    open = false; stage.classList.remove('open', 'bloom', 'flip', 'swapping');
    bubbles.setAttribute('aria-hidden', 'true'); bar.setAttribute('aria-expanded', 'false');
    for (const tool of tools) tool.tabIndex = -1;
  }
  stage.style.setProperty('--look-x', '0'); stage.style.setProperty('--look-y', '0');
  void api.dragStart().then(() => requestAnimationFrame(dragFrame));
});
// Mirada: los ojos del avatar siguen al cursor (posición relativa a la ventana, enviada por el
// proceso principal) y parpadean de vez en cuando.
function lookAt(point) {
  if (dragging) return;
  const box = logo.getBoundingClientRect();
  if (!box.width) return;
  const dx = point.x - (box.left + box.width / 2), dy = point.y - (box.top + box.height / 2);
  const distance = Math.hypot(dx, dy), reach = Math.min(1, distance / 90);
  const x = distance ? dx / distance * reach : 0, y = distance ? dy / distance * reach : 0;
  stage.style.setProperty('--look-x', x.toFixed(3)); stage.style.setProperty('--look-y', y.toFixed(3));
}
function blink() {
  if (!document.hidden && !dragging) {
    logo.classList.add('blink'); setTimeout(() => logo.classList.remove('blink'), 170);
    // A veces un doble parpadeo, como una persona.
    if (Math.random() < 0.2) setTimeout(() => { logo.classList.add('blink'); setTimeout(() => logo.classList.remove('blink'), 150); }, 320);
  }
  setTimeout(blink, 2600 + Math.random() * 3800);
}
setTimeout(blink, 1800);
// Un pulso por cuadro de la pantalla mientras se arrastra: el círculo se mueve al ritmo del monitor.
function dragFrame() { if (!dragging) return; api.dragTick(); requestAnimationFrame(dragFrame); }
async function endPress(event) {
  if (!press || event.pointerId !== press.id) return;
  pressedFor = performance.now() - press.at;
  press = null;
  if (bar.hasPointerCapture(event.pointerId)) bar.releasePointerCapture(event.pointerId);
  if (!dragging) return;
  if (menuDragging) {
    dragging = false; menuDragging = false; suppressClick = true; stage.classList.remove('menu-drag');
    setTimeout(() => { suppressClick = false; }, 400);
    const result = await api.dragEnd();
    // Soltado arriba: se fija como fila y el menú de burbujas se cierra.
    if (result?.docked) {
      open = false; stage.classList.remove('open', 'bloom', 'flip');
      bubbles.setAttribute('aria-hidden', 'true'); bar.setAttribute('aria-expanded', 'false');
      setDocked(true);
    } else if (result) { stage.classList.toggle('flip', !!result.flip); placeBubbles(); }
    return;
  }
  dragging = false; suppressClick = true; resetDrag();
  setTimeout(() => { suppressClick = false; }, 400);
  const result = await api.dragEnd();
  if (result) setDocked(result.docked);
  // Lanzada: el vuelo y el «chicle» llegan después (stuck); si no, mareo al soltarla.
  if (result?.thrown) return;
  if (result?.dizzy) dizzy();
  // Pequeño rebote del pingüino al soltarlo.
  stage.classList.remove('landed'); void stage.offsetWidth; stage.classList.add('landed');
  setTimeout(() => stage.classList.remove('landed'), 700);
}
bar.addEventListener('pointerup', event => { void endPress(event); });
bar.addEventListener('pointercancel', event => { void endPress(event); });
// Al volverse círculo la ventana cambia de tamaño y la barra puede perder la captura del puntero:
// se escucha la soltada en todo el documento para que el arrastre nunca quede pegado al cursor.
document.addEventListener('pointerup', event => { if (dragging) void endPress(event); });
// Clic en la zona transparente sobre las burbujas: se cierra el menú.
stage.addEventListener('click', event => { if (open && event.target === bubbles) void setOpen(false); });
$('tool-cast').onclick = () => { void run(state.sending ? 'stop' : 'transmit'); };
$('tool-net').onclick = () => { void run('internet'); };
// Ayuda al pasar el mouse (tras una pausa breve): «Herramientas» y «Más opciones».
let hintTimer = null;
const hideHint = () => { clearTimeout(hintTimer); hintTimer = null; void api.hint(false); };
bar.addEventListener('pointerenter', () => {
  clearTimeout(hintTimer);
  if (open || docked || dragging) return;
  hintTimer = setTimeout(() => { if (!open && !docked && !dragging) void api.hint(true); }, 450);
});
bar.addEventListener('pointerleave', hideHint);
bar.addEventListener('pointerdown', hideHint);
bar.addEventListener('contextmenu', hideHint);
// Mientras conecta o desconecta, otro clic no hace nada (la burbuja muestra la carga).
$('tool-vpn').onclick = () => { if (!state.vpnBusy) void run(state.vpn ? 'vpn-disconnect' : 'vpn-connect'); };
$('tool-menu').onclick = () => { void run('menu'); };
$('tool-update').onclick = () => { void run('updates'); };
$('tool-weather').onclick = () => { void run('weather'); };
$('tool-home').onclick = () => { void run('home'); };
$('weather-credit').onclick = () => { void api.command('weather-source'); };
$('dock-edit').onclick = () => setEditing(!editing);
$('dock-more').onclick = () => {
  // Sin acción por ahora: un pequeño gesto confirma el clic.
  const more = $('dock-more'); more.classList.remove('nudge'); void more.offsetWidth; more.classList.add('nudge');
};
$('tool-theme').onclick = () => {
  LumaTheme.set($('tool-theme').dataset.next);
  renderTools();
  const button = $('tool-theme'); button.classList.remove('spin'); void button.offsetWidth; button.classList.add('spin');
  void api.command('theme');
};
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && editing) { event.preventDefault(); setEditing(false); return; }
  if (event.key === 'Escape' && open) { event.preventDefault(); void setOpen(false).then(() => bar.focus()); }
  if ((!open && !docked) || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  const enabled = [...tools, ...(docked ? [$('dock-more'), $('dock-edit')] : [])].filter(tool => !tool.disabled && tool.offsetParent);
  const index = enabled.indexOf(document.activeElement);
  event.preventDefault();
  enabled[(index + (event.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length]?.focus();
});
window.addEventListener('storage', event => { if (event.key === 'lumacast-theme') { LumaTheme.set(LumaTheme.get()); renderTools(); } });
api.onData(apply);
// La barra se muestra sin quitarle el foco a nadie, pero la página igual cree tenerlo: se cuenta como
// «en uso» solo con el mouse encima, el arrastre o el menú abierto.
window.LumaMotion?.setFocused(false);
window.LumaMotion?.setFps(15);
api.onClose(() => { void setOpen(false); });
api.state().then(apply).catch(() => {});
renderTools();
