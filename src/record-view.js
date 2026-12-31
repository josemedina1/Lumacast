// Página Grabar pantalla: qué grabar, con qué sonido y cámara, y las grabaciones guardadas.
window.LumaRecord = (() => {
  let view = null, working = false;
  const make = (tag, text = '', className = '') => { const element = document.createElement(tag); if (text) element.textContent = text; if (className) element.className = className; return element; };
  const clock = s => (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + String(Math.floor(s / 60) % 60).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  const size = bytes => bytes >= 1e9 ? (bytes / 1e9).toFixed(1).replace('.', ',') + ' GB' : Math.max(0.1, bytes / 1e6).toFixed(1).replace('.', ',') + ' MB';
  const say = text => { $('record-message').textContent = text; };
  const option = (value, text) => { const item = make('option', text); item.value = value; return item; };
  const prefs = () => { try { return JSON.parse(localStorage.getItem('luma-record')) || {}; } catch { return {}; } };
  function savePrefs() { try { localStorage.setItem('luma-record', JSON.stringify({ target: $('record-target').value, mic: $('record-mic').checked, pc: $('record-pc').checked, camera: $('record-camera').checked, micId: $('record-mic-device').value, cameraId: $('record-camera-device').value })); } catch { /* sin guardar */ } }
  function render() {
    if (!view) return; const idle = view.phase === 'idle', on = ['recording', 'paused'].includes(view.phase);
    $('record-headline').textContent = { idle: 'Listo para grabar', choosing: 'Elige la zona…', starting: 'Preparando…', recording: 'Grabando', paused: 'En pausa', saving: 'Guardando el video…' }[view.phase];
    $('record-icon').dataset.state = idle ? 'idle' : view.phase === 'paused' ? 'reboot' : 'busy';
    $('record-start').hidden = !idle; $('record-start').disabled = working; $('record-stop').hidden = !on; $('record-options').hidden = !idle;
    const wanted = $('record-target').value || prefs().target || 'area'; $('record-target').replaceChildren(option('area', 'Elegir una zona'), ...view.displays.map(item => option(item.id, (view.displays.length > 1 ? item.name : 'Pantalla completa') + ' · ' + item.size)));
    $('record-target').value = wanted; if ($('record-target').selectedIndex < 0) $('record-target').value = 'area';
    $('record-mic-device').disabled = !$('record-mic').checked; $('record-camera-device').disabled = !$('record-camera').checked;
    $('record-saved-card').hidden = !view.list.length; $('record-folder').textContent = view.folder;
    $('record-saved').replaceChildren(...view.list.map(item => {
      const row = make('li'), text = make('div'), open = make('button', 'Ver', 'secondary'), folder = make('button', 'Carpeta', 'secondary'), remove = make('button', 'Borrar', 'secondary');
      text.append(make('span', item.name.replace(/\.\w+$/, '')), make('small', (item.seconds ? clock(item.seconds) + ' · ' : '') + size(item.size)));
      for (const button of [open, folder, remove]) { button.type = 'button'; button.setAttribute('aria-label', button.textContent + ' ' + item.name); }
      open.onclick = () => void run(() => api.recordOpen(item.name)); folder.onclick = () => void run(() => api.recordReveal(item.name));
      remove.onclick = () => { if (remove.dataset.sure) void run(() => api.recordRemove(item.name), 'El video quedó en la Papelera de reciclaje.'); else { remove.dataset.sure = '1'; remove.textContent = '¿Borrar?'; setTimeout(() => { delete remove.dataset.sure; remove.textContent = 'Borrar'; }, 4000); } };
      row.append(text, open, folder, remove); return row;
    }));
  }
  function update(next) {
    const { saved, message, options, ...state } = next; view = state;
    // Lo que se cambió al elegir la zona o al grabar queda para la próxima vez.
    if (options) { $('record-mic').checked = options.mic; $('record-camera').checked = options.camera; for (const [id, key] of [['record-mic-device', 'micId'], ['record-camera-device', 'cameraId']]) if ([...$(id).options].some(item => item.value === options[key])) $(id).value = options[key]; savePrefs(); }
    render();
    if (saved !== undefined) { if (window.LumaFeatures?.allows('record') !== false && currentPage !== 'record') show('record'); say(message || (saved ? 'Listo: se guardó «' + saved + '».' : 'No se guardó ningún video.')); }
  }
  async function run(task, done = '') { if (working) return; working = true; say(''); try { const next = await task(); if (next?.phase) view = next; say(done); } catch (error) { say(cleanError(error)); } working = false; render(); }
  async function fillDevices() {
    let all = []; try { all = await navigator.mediaDevices.enumerateDevices(); } catch { /* sin permiso */ }
    for (const [id, kind, key, usual, name] of [['record-mic-device', 'audioinput', 'micId', 'Micrófono de Windows', 'Micrófono'], ['record-camera-device', 'videoinput', 'cameraId', 'Cámara de Windows', 'Cámara']]) {
      const list = all.filter(item => item.kind === kind && item.deviceId && !['default', 'communications'].includes(item.deviceId)), wanted = $(id).value || prefs()[key] || '';
      $(id).replaceChildren(option('', usual), ...list.map((item, index) => option(item.deviceId, item.label || name + ' ' + (index + 1)))); if (list.some(item => item.deviceId === wanted)) $(id).value = wanted;
    }
    const camera = all.some(item => item.kind === 'videoinput'); $('record-camera').disabled = !camera; if (!camera) $('record-camera').checked = false; $('record-no-camera').hidden = camera; render();
  }
  async function open() {
    show('record'); status('Grabar pantalla.'); $('record-back').focus(); const first = !view;
    try { view = await api.recordState(); if (first) { const saved = prefs(); for (const id of ['mic', 'pc', 'camera']) if (typeof saved[id] === 'boolean') $('record-' + id).checked = saved[id]; } render(); void fillDevices(); } catch (error) { say(cleanError(error)); }
  }
  $('home-record').onclick = () => { if (!busy) void open(); };
  $('record-back').onclick = () => { if (!busy) void initialize(); };
  for (const id of ['mic', 'pc', 'camera', 'target', 'mic-device', 'camera-device']) $('record-' + id).onchange = () => { savePrefs(); render(); };
  $('record-start').onclick = () => {
    const name = id => ($(id).value ? $(id).selectedOptions[0].textContent : ''); savePrefs();
    void run(() => api.recordStart({ target: $('record-target').value, mic: $('record-mic').checked, micId: $('record-mic-device').value, micName: name('record-mic-device'), pc: $('record-pc').checked, camera: $('record-camera').checked, cameraId: $('record-camera-device').value, cameraName: name('record-camera-device') }));
  };
  $('record-stop').onclick = () => void api.recordStop();
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (view) void fillDevices(); });
  return { update, open };
})();
