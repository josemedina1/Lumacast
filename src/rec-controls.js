// Micrófono y cámara al grabar la pantalla: un botón para encender o apagar y una flecha para cambiar de
// dispositivo. Lo usan la selección de zona (capture.js) y la barra de grabación (recorder.js).
window.LumaRecControls = ({ host, api, place, closed = () => {} }) => {
  const KINDS = {
    mic: { device: 'audioinput', id: 'micId', name: 'micName', on: 'Silenciar el micrófono', off: 'Activar el micrófono', list: 'Cambiar de micrófono', usual: 'Micrófono de Windows', none: 'No hay un micrófono conectado', icon: ['M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z', 'M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21'] },
    camera: { device: 'videoinput', id: 'cameraId', name: 'cameraName', on: 'Apagar la cámara', off: 'Encender la cámara', list: 'Cambiar de cámara', usual: 'Cámara de Windows', none: 'No hay una cámara conectada', icon: ['M5.5 6.5h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z', 'M15.5 11l5-3v8l-5-3'] }
  };
  const SVG = 'http://www.w3.org/2000/svg', parts = {}; let options = {}, devices = [], opened = null;
  function svg(paths, className = '') {
    const icon = document.createElementNS(SVG, 'svg'); icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true'); if (className) icon.setAttribute('class', className);
    for (const d of paths) { const path = document.createElementNS(SVG, 'path'); path.setAttribute('d', d); icon.append(path); } return icon;
  }
  const menu = document.createElement('div'); menu.className = 'rec-menu'; menu.setAttribute('role', 'menu'); menu.hidden = true; document.body.append(menu);
  const found = kind => devices.filter(item => item.kind === KINDS[kind].device && item.deviceId && !['default', 'communications'].includes(item.deviceId));
  function close(focus = false) { if (!opened) return; const kind = opened; opened = null; menu.hidden = true; parts[kind].more.setAttribute('aria-expanded', 'false'); closed(); if (focus) parts[kind].more.focus(); }
  async function open(kind) {
    const same = opened === kind; close(); if (same) return;
    await load(); const spec = KINDS[kind], list = found(kind);
    const entries = [{ deviceId: '', label: spec.usual }, ...list.map((item, index) => ({ deviceId: item.deviceId, label: item.label || spec.usual.split(' ')[0] + ' ' + (index + 1) }))];
    const current = list.find(item => item.deviceId === options[spec.id] || (options[spec.name] && item.label === options[spec.name]))?.deviceId || '';
    menu.replaceChildren(...entries.map(item => {
      const button = document.createElement('button'); button.type = 'button'; button.setAttribute('role', 'menuitemradio'); button.setAttribute('aria-checked', String(item.deviceId === current)); button.textContent = item.label; button.title = item.label;
      button.onclick = () => { close(true); void api.setOptions({ [kind]: true, [spec.id]: item.deviceId, [spec.name]: item.deviceId ? item.label : '' }); }; return button;
    }));
    opened = kind; menu.setAttribute('aria-label', spec.list); menu.hidden = false; parts[kind].more.setAttribute('aria-expanded', 'true');
    await place(menu, parts[kind].box); (menu.querySelector('[aria-checked=true]') || menu.firstChild)?.focus();
  }
  for (const [kind, spec] of Object.entries(KINDS)) {
    const box = document.createElement('div'), main = document.createElement('button'), more = document.createElement('button'); box.className = 'rec-split'; box.dataset.kind = kind;
    main.type = more.type = 'button'; main.id = 'rec-' + kind; main.className = 'rec-main'; main.append(svg(spec.icon), svg(['M4 4l16 16'], 'rec-slash')); more.id = 'rec-' + kind + '-more'; more.className = 'rec-more'; more.title = spec.list; more.setAttribute('aria-label', spec.list); more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false'); more.append(svg(['M7 10l5 5 5-5']));
    main.onclick = () => { close(); void api.setOptions({ [kind]: !options[kind] }); }; more.onclick = () => void open(kind);
    box.append(main, more); host.append(box); parts[kind] = { box, main, more };
  }
  function paint() {
    for (const [kind, spec] of Object.entries(KINDS)) {
      const { box, main, more } = parts[kind], on = !!options[kind], none = !on && !found(kind).length; box.dataset.on = String(on); main.disabled = more.disabled = none;
      main.setAttribute('aria-pressed', String(on)); main.title = none ? spec.none : on ? spec.on : spec.off; main.setAttribute('aria-label', main.title);
    }
  }
  async function load() { try { devices = await navigator.mediaDevices.enumerateDevices(); } catch { devices = []; } paint(); }
  function update(next) { options = next || {}; paint(); }
  addEventListener('blur', () => close()); document.addEventListener('pointerdown', event => { if (opened && !menu.contains(event.target) && !event.target.closest('.rec-split')) close(); }, true);
  // Escape cierra solo la lista, no la ventana.
  addEventListener('keydown', event => {
    if (!opened) return; if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(true); return; }
    if (event.key === 'Enter') { event.stopImmediatePropagation(); return; }
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); const items = [...menu.children], index = items.indexOf(document.activeElement); items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus(); }
  }, true);
  navigator.mediaDevices?.addEventListener?.('devicechange', () => void load());
  void load(); void api.options().then(update); api.onOptions(update);
  return { get open() { return !!opened; }, close };
};
