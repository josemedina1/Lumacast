// Barra flotante: muestra red y clima en vivo y despliega el menú de burbujas.
const api = window.lumaWidget;
const $ = id => document.getElementById(id);
const stage = $('stage'), bar = $('bar'), bubbles = $('bubbles');
const tools = [...bubbles.querySelectorAll('.bubble')];
const dockEnd = $('dock-end'), logo = $('logo');
const HINT = 'Clic: herramientas · Doble clic: abrir LumaCast · Mantén y arrastra para mover';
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
  const hint = docked ? DOCK_HINT : HINT;
  bar.title = Number.isFinite(net.ping) ? `Latencia hacia ${net.via === 'receiver' ? 'el receptor' : 'el router'}: ${net.ping} ms\n${hint}` : hint;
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
function renderTools() {
  const sender = state.role !== 'receiver';
  $('tool-cast').classList.toggle('is-stop', sender && state.sending);
  $('tool-cast-label').textContent = !sender ? 'Solo en emisor' : state.sending ? 'Detener' : 'Transmitir';
  $('tool-cast').disabled = !sender;
  $('tool-cast').setAttribute('aria-label', !sender ? 'Transmitir (solo en el notebook emisor)' : state.sending ? 'Detener la transmisión' : 'Transmitir pantalla');
  $('tool-switch').disabled = !sender || !state.sending;
  $('tool-switch').setAttribute('aria-label', 'Cambiar la ventana transmitida');
  $('tool-menu').setAttribute('aria-label', 'Abrir el menú principal de LumaCast');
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
  if (docked) { open = false; stage.classList.remove('open', 'flip'); }
  else setEditing(false);
  stage.classList.toggle('docked', docked);
  dockEnd.hidden = !docked;
  bubbles.setAttribute('aria-hidden', String(!docked && !open));
  for (const tool of tools) tool.tabIndex = docked ? 0 : -1;
  bar.setAttribute('aria-expanded', String(docked));
  bar.title = docked ? DOCK_HINT : HINT;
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
}
function resetDrag() {
  stage.classList.remove('dragging', 'near-top');
  for (const name of ['--tilt', '--stretch-angle', '--stretch', '--squash']) stage.style.removeProperty(name);
}
// Entrada al minimizar LumaCast: la barra emerge desde el avatar.
function emerge() { stage.classList.remove('emerge'); void stage.offsetWidth; stage.classList.add('emerge'); setTimeout(() => stage.classList.remove('emerge'), 900); }
function apply(data = {}) {
  if ('docked' in data) setDocked(data.docked);
  if (data.drag && dragging) renderDrag(data.drag);
  if (data.emerge) emerge();
  // Fondo de la pantalla detrás de la barra: claro, oscuro o mixto (lo decide el proceso principal).
  if (data.backdrop) stage.dataset.backdrop = data.backdrop;
  if ('role' in data || 'sending' in data || 'update' in data) { state = { ...state, ...data }; renderTools(); }
  if (data.network) renderNetwork(data.network);
  if (data.weather) renderWeather(data.weather);
}

async function setOpen(value, { focus = false } = {}) {
  if (busy || value === open || (value && docked)) return;
  busy = true;
  try {
    if (value) {
      const layout = await api.expand();
      // Cerca del borde superior las burbujas se despliegan bajo la barra.
      stage.classList.toggle('flip', !!layout?.flip);
      open = true; renderTools();
      // Un cuadro para que la ventana crezca antes de lanzar la animación de las burbujas.
      requestAnimationFrame(() => requestAnimationFrame(() => stage.classList.add('open')));
      bubbles.setAttribute('aria-hidden', 'false');
      for (const tool of tools) tool.tabIndex = 0;
      if (focus) setTimeout(() => $('tool-menu').focus(), 60);
    } else {
      open = false; stage.classList.remove('open');
      bubbles.setAttribute('aria-hidden', 'true');
      for (const tool of tools) tool.tabIndex = -1;
      await new Promise(resolve => setTimeout(resolve, 260));
      if (!open) { await api.collapse(); stage.classList.remove('flip'); }
    }
    bar.setAttribute('aria-expanded', String(open));
  } finally { busy = false; }
}
async function run(command) {
  if (!docked) await setOpen(false);
  await api.command(command);
}

// Clic: burbujas (con una breve espera para distinguirlo del doble clic). Doble clic: abre
// LumaCast. Mantener el clic y mover: arrastra la barra a cualquier lugar de la pantalla.
let clickTimer = null, press = null, dragging = false, suppressClick = false;
bar.addEventListener('click', event => {
  if (suppressClick) { suppressClick = false; return; }
  if (docked) return;
  if (event.detail === 0) { void setOpen(!open, { focus: true }); return; }
  if (event.detail > 1) return;
  clearTimeout(clickTimer);
  clickTimer = setTimeout(() => { void setOpen(!open); }, 240);
});
bar.addEventListener('dblclick', () => { clearTimeout(clickTimer); void run('menu'); });
bar.addEventListener('pointerdown', event => {
  if (event.button !== 0 || open) return;
  press = { x: event.clientX, y: event.clientY, id: event.pointerId };
  bar.setPointerCapture(event.pointerId);
});
bar.addEventListener('pointermove', event => {
  if (!press || dragging || event.pointerId !== press.id) return;
  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) return;
  dragging = true; clearTimeout(clickTimer); stage.classList.remove('landed', 'emerge'); stage.classList.add('dragging');
  void api.dragStart().then(() => requestAnimationFrame(dragFrame));
});
// Un pulso por cuadro de la pantalla mientras se arrastra: el círculo se mueve al ritmo del monitor.
function dragFrame() { if (!dragging) return; api.dragTick(); requestAnimationFrame(dragFrame); }
async function endPress(event) {
  if (!press || event.pointerId !== press.id) return;
  press = null;
  if (bar.hasPointerCapture(event.pointerId)) bar.releasePointerCapture(event.pointerId);
  if (!dragging) return;
  dragging = false; suppressClick = true; resetDrag();
  setTimeout(() => { suppressClick = false; }, 400);
  const result = await api.dragEnd();
  if (result) setDocked(result.docked);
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
$('tool-switch').onclick = () => { void run('switch'); };
$('tool-menu').onclick = () => { void run('menu'); };
$('tool-update').onclick = () => { void run('updates'); };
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
api.onClose(() => { void setOpen(false); });
api.state().then(apply).catch(() => {});
renderTools();
