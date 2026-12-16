// Barra flotante: muestra red y clima en vivo y despliega el menú de burbujas.
const api = window.lumaWidget;
const $ = id => document.getElementById(id);
const stage = $('stage'), bar = $('bar'), bubbles = $('bubbles');
const tools = [...bubbles.querySelectorAll('.bubble')];
const HINT = 'Clic: herramientas · Doble clic: abrir LumaCast · Mantén y arrastra para mover';
let open = false, busy = false, state = { role: 'sender', sending: false, update: null };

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
  bar.title = Number.isFinite(net.ping) ? `Latencia hacia ${net.via === 'receiver' ? 'el receptor' : 'el router'}: ${net.ping} ms\n${HINT}` : HINT;
}
function renderWeather(weather) {
  if (!weather) return;
  $('weather-icon').dataset.icon = weather.icon || 'cloud';
  $('weather-temp').textContent = weather.ok ? `${weather.temperature}°` : '--°';
  $('weather-text').textContent = weather.text || 'Clima';
  $('weather-city').textContent = weather.ok ? (weather.city || 'Tu ubicación') + (weather.source === 'network' ? ' · aprox.' : '') : (weather.city || 'Sin datos');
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
function apply(data = {}) {
  if ('role' in data || 'sending' in data || 'update' in data) { state = { ...state, ...data }; renderTools(); }
  if (data.network) renderNetwork(data.network);
  if (data.weather) renderWeather(data.weather);
}

async function setOpen(value, { focus = false } = {}) {
  if (busy || value === open) return;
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
  await setOpen(false);
  await api.command(command);
}

// Clic: burbujas (con una breve espera para distinguirlo del doble clic). Doble clic: abre
// LumaCast. Mantener el clic y mover: arrastra la barra a cualquier lugar de la pantalla.
let clickTimer = null, press = null, dragging = false, suppressClick = false;
bar.addEventListener('click', event => {
  if (suppressClick) { suppressClick = false; return; }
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
  dragging = true; clearTimeout(clickTimer); stage.classList.add('dragging');
  void api.dragStart({ x: press.x, y: press.y });
});
async function endPress(event) {
  if (!press || event.pointerId !== press.id) return;
  press = null;
  if (bar.hasPointerCapture(event.pointerId)) bar.releasePointerCapture(event.pointerId);
  if (!dragging) return;
  dragging = false; suppressClick = true; stage.classList.remove('dragging');
  setTimeout(() => { suppressClick = false; }, 400);
  await api.dragEnd();
}
bar.addEventListener('pointerup', event => { void endPress(event); });
bar.addEventListener('pointercancel', event => { void endPress(event); });
// Clic en la zona transparente sobre las burbujas: se cierra el menú.
stage.addEventListener('click', event => { if (open && event.target === bubbles) void setOpen(false); });
$('tool-cast').onclick = () => { void run(state.sending ? 'stop' : 'transmit'); };
$('tool-switch').onclick = () => { void run('switch'); };
$('tool-menu').onclick = () => { void run('menu'); };
$('tool-update').onclick = () => { void run('updates'); };
$('tool-theme').onclick = () => {
  LumaTheme.set($('tool-theme').dataset.next);
  renderTools();
  const button = $('tool-theme'); button.classList.remove('spin'); void button.offsetWidth; button.classList.add('spin');
  void api.command('theme');
};
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && open) { event.preventDefault(); void setOpen(false).then(() => bar.focus()); }
  if (!open || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  const enabled = tools.filter(tool => !tool.disabled);
  const index = enabled.indexOf(document.activeElement);
  event.preventDefault();
  enabled[(index + (event.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length]?.focus();
});
window.addEventListener('storage', event => { if (event.key === 'lumacast-theme') { LumaTheme.set(LumaTheme.get()); renderTools(); } });
api.onData(apply);
api.onClose(() => { void setOpen(false); });
api.state().then(apply).catch(() => {});
renderTools();
