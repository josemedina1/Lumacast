// Grabar pantalla: una zona o una pantalla completa, con micrófono, audio del PC y cámara a elección. El video
// queda en Videos\Grabaciones-LumaCast y se escribe cada segundo: si el equipo se apaga, lo grabado se conserva.
// La barra de control y el borde de la zona no salen en el video; la cámara sí (es una ventana sobre la pantalla).
const { BrowserWindow, desktopCapturer, screen, ipcMain, shell, app, powerSaveBlocker, globalShortcut } = require('electron');
const fs = require('node:fs'), path = require('node:path'), { pathToFileURL } = require('node:url');

const NAME = /^Grabación \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( \d+)?\.(mp4|webm)$/, STOP_KEY = 'Control+Alt+R';
const BAR = { width: 452, height: 54 };
const pad = number => String(number).padStart(2, '0');
const fileName = (format, date = new Date()) => `Grabación ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}.${pad(date.getMinutes())}.${pad(date.getSeconds())}.${format}`;
// Zona elegida, como fracción de la pantalla (así sirve con cualquier escala de Windows).
function checkArea(area) {
  const { x, y, w, h } = area || {}; if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.0001 || y + h > 1.0001) throw new Error('La zona elegida no es válida.');
  return { x, y, w, h };
}
const page = name => path.join(__dirname, name), pageUrl = name => pathToFileURL(page(name)).href;

class ScreenRecorder {
  // pick(): abre la selección de zona · hide()/show(): aparta y devuelve la ventana de LumaCast
  // picker(): la ventana de selección mientras se elige la zona
  constructor({ folder, index, pick, picker = () => null, hide, show, changed, testMode = false }) {
    Object.assign(this, { index, pick, picker, hide, show, changed, testMode, folder: folder || path.join(app.getPath('videos'), 'Grabaciones-LumaCast') });
    this.phase = 'idle'; this.windows = {}; this.job = null; this.file = null; this.seconds = 0; this.options = {}; this.sources = null;
    const from = (kind, event) => { const window = this.windows[kind]; return !!window && !window.isDestroyed() && event.sender === window.webContents; };
    const on = (name, kind, handler) => ipcMain.handle(name, (event, ...args) => { if (!from(kind, event)) throw new Error('Origen no autorizado.'); return handler(...args); });
    on('recorder-job', 'bar', () => ({ ...this.job, ...this.options, pc: this.job.pc })); on('recorder-camera', 'camera', () => ({ id: this.options.cameraId, name: this.options.cameraName }));
    // Micrófono y cámara se cambian al elegir la zona y también mientras graba.
    for (const [name, handler] of [['rec-options', () => this.view()], ['rec-set', change => this.setOptions(change)]]) ipcMain.handle(name, (event, ...args) => { if (!this.active || (!from('bar', event) && event.sender !== this.picker())) throw new Error('Origen no autorizado.'); return handler(...args); });
    on('recorder-menu', 'bar', height => this.barMenu(height));
    on('recorder-begin', 'bar', format => this.begin(format)); on('recorder-chunk', 'bar', data => this.write(data));
    on('recorder-phase', 'bar', phase => { if (['recording', 'paused', 'saving'].includes(phase)) { this.phase = phase; this.tell(); } });
    on('recorder-end', 'bar', (seconds, problem) => this.end(seconds, problem));
    on('recorder-camera-failed', 'camera', () => { this.problem = 'No se pudo abrir la cámara. Revisa que otro programa no la esté usando.'; this.setOptions({ camera: false }, true); });
  }
  get active() { return this.phase !== 'idle'; }
  state() { return { phase: this.phase, folder: this.folder, list: this.list(), displays: screen.getAllDisplays().map((display, index) => ({ id: String(display.id), name: `Pantalla ${index + 1}` + (display.id === screen.getPrimaryDisplay().id ? ' (principal)' : ''), size: Math.round(display.bounds.width * display.scaleFactor) + ' × ' + Math.round(display.bounds.height * display.scaleFactor) })) }; }
  tell(extra = {}) { this.changed({ ...this.state(), ...extra }); }
  lengths() { try { return JSON.parse(fs.readFileSync(this.index, 'utf8')) || {}; } catch { return {}; } }
  list() {
    let names = []; try { names = fs.readdirSync(this.folder).filter(name => NAME.test(name)); } catch { /* aún no hay */ }
    const lengths = this.lengths();
    return names.map(name => { try { const { size, mtimeMs } = fs.statSync(path.join(this.folder, name)); return { name, size, time: mtimeMs, seconds: Number(lengths[name]) || 0 }; } catch { return null; } }).filter(item => item?.size && item.name !== this.name).sort((a, b) => b.time - a.time).slice(0, 100);
  }
  path(name) { if (!NAME.test(String(name))) throw new Error('Grabación no válida.'); const file = path.join(this.folder, name); if (!fs.existsSync(file)) throw new Error('Esa grabación ya no está en la carpeta.'); return file; }
  async open(name) { const problem = await shell.openPath(this.path(name)); if (problem) throw new Error('Windows no pudo abrir el video.'); }
  reveal(name) { shell.showItemInFolder(this.path(name)); }
  async remove(name) { await shell.trashItem(this.path(name)); return this.state(); }
  // Los nombres de micrófonos y cámaras, para la lista de las flechas.
  labels(contents) { return this.active && (contents === this.picker() || contents === this.windows.bar?.webContents); }
  view() { return { ...this.options, problem: this.problem || '' }; }
  setOptions(change = {}, failed = false) {
    const before = this.options, next = { ...before }; if (!failed) this.problem = '';
    for (const key of ['mic', 'camera']) if (typeof change[key] === 'boolean') next[key] = change[key];
    for (const key of ['micId', 'micName', 'cameraId', 'cameraName']) if (typeof change[key] === 'string') next[key] = change[key].slice(0, 300);
    this.options = next; const camera = this.windows.camera; this.syncCamera();
    if (camera && this.windows.camera === camera && (before.cameraId !== next.cameraId || before.cameraName !== next.cameraName)) camera.webContents.send('recorder-camera-change');
    this.windows.bar?.webContents.send('rec-options', this.view()); this.picker()?.send('rec-options', this.view()); this.tell({ options: next }); return this.view();
  }
  // La cámara vive en su propia ventana: se abre y se cierra sin cortar la grabación.
  syncCamera(zone = this.zone) {
    if (!this.options.camera || !this.active || !zone) { const window = this.windows.camera; this.windows.camera = null; if (window && !window.isDestroyed()) window.destroy(); return; }
    const size = Math.max(90, Math.min(220, Math.round(Math.min(zone.width, zone.height) * 0.4))), rect = { x: zone.x + 14, y: zone.y + zone.height - size - 14, width: size, height: size }, window = this.windows.camera;
    if (!window) { this.openWindow('camera', rect, 'recorder-camera.html'); return; }
    // Si la persona la arrastró dentro de la zona, se queda donde está.
    const now = window.getBounds(); if (now.x < zone.x || now.y < zone.y || now.x + now.width > zone.x + zone.width || now.y + now.height > zone.y + zone.height) window.setBounds(rect);
  }
  // La lista de dispositivos se abre sobre la barra (o debajo, si arriba no cabe): la ventana crece y vuelve.
  barMenu(height) {
    const window = this.windows.bar, extra = Math.max(0, Math.min(240, Math.round(Number(height) || 0))), now = window.getBounds(), base = this.barGrow || { extra: 0, below: false };
    const bar = { x: now.x, y: base.below ? now.y : now.y + base.extra, ...BAR }, area = screen.getDisplayMatching(bar).workArea, below = !!extra && bar.y - extra < area.y;
    this.barGrow = { extra, below }; window.setBounds({ ...bar, y: below ? bar.y : bar.y - extra, height: BAR.height + extra }); return { below };
  }
  // Windows demora cerca de un segundo en listar las pantallas: se pide mientras se elige la zona.
  warm() { return this.sources ||= desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(error => { this.sources = null; throw error; }); }
  // Solo las ventanas del grabador, y solo mientras hay una grabación en marcha.
  allows(contents, permission, details = {}) {
    const is = kind => !!this.windows[kind] && !this.windows[kind].isDestroyed() && contents === this.windows[kind].webContents, types = details.mediaTypes || [];
    if (!this.active) return false;
    if (is('camera')) return this.options.camera && permission === 'media' && types.length === 1 && types[0] === 'video';
    return !!this.job && is('bar') && (permission === 'display-capture' || (permission === 'media' && (!types.length || (types.length === 1 && types[0] === 'audio' && (this.options.mic || this.job.pc)))));
  }
  async source(request) {
    if (!this.active || !this.job || request.frame?.url !== pageUrl('recorder.html')) return null;
    const sources = await this.warm(), source = sources.find(item => item.display_id === this.job.display) || (sources.length === 1 ? sources[0] : null);
    return source ? { video: source, ...(this.job.pc && request.audioRequested ? { audio: 'loopback' } : {}) } : {};
  }
  async start(input = {}) {
    if (this.active) throw new Error('Ya hay una grabación en curso.');
    const text = value => String(value || '').slice(0, 300);
    this.options = { mic: input.mic === true, micId: text(input.micId), micName: text(input.micName), camera: input.camera === true, cameraId: text(input.cameraId), cameraName: text(input.cameraName) };
    this.phase = 'choosing'; this.problem = ''; this.seconds = 0; this.sources = null; this.tell();
    try {
      // Siempre se abre la selección (con la pantalla completa ya marcada si se pidió), para revisar micrófono y cámara antes.
      const wanted = input.target === 'area' ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) : screen.getAllDisplays().find(item => String(item.id) === String(input.target)) || screen.getPrimaryDisplay();
      this.zone = wanted.workArea; const picking = this.pick({ display: wanted, full: input.target !== 'area', ready: () => { this.syncCamera(); setTimeout(() => { if (this.active) this.warm().catch(() => {}); }, 150); } }); this.hide();
      const picked = await picking; if (!picked) return this.cancel(); const display = picked.display, area = checkArea(picked.area);
      this.job = { display: String(display.id), area, full: area.w > 0.999 && area.h > 0.999, pc: input.pc === true, wait: this.testMode ? 1 : 3 };
      const { bounds, workArea } = display, zone = { x: Math.round(bounds.x + area.x * bounds.width), y: Math.round(bounds.y + area.y * bounds.height), width: Math.round(area.w * bounds.width), height: Math.round(area.h * bounds.height) };
      if (!this.job.full) this.openWindow('frame', { x: zone.x - 3, y: zone.y - 3, width: zone.width + 6, height: zone.height + 6, focusable: false }, 'recorder-frame.html');
      this.zone = this.job.full ? workArea : zone; this.syncCamera(); this.barGrow = null;
      const { width, height } = BAR; let x = zone.x + (zone.width - width) / 2, y = zone.y + zone.height + 10;
      x = Math.max(workArea.x + 6, Math.min(x, workArea.x + workArea.width - width - 6)); y = Math.min(y, workArea.y + workArea.height - height - 8);
      this.openWindow('bar', { x: Math.round(x), y: Math.round(y), width, height }, 'recorder.html');
      this.phase = 'starting'; this.tell(); return this.state();
    } catch (error) { this.reset(); this.show(); this.tell(); throw error; }
  }
  openWindow(kind, options, file) {
    const window = this.windows[kind] = new BrowserWindow({ ...options, show: false, frame: false, transparent: true, hasShadow: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true, title: 'LumaCast · Grabación',
      webPreferences: { preload: page('recorder-preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    window.setAlwaysOnTop(true, 'screen-saver'); if (kind !== 'camera') window.setContentProtection(true); if (kind === 'frame') window.setIgnoreMouseEvents(true);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); window.webContents.on('will-navigate', event => event.preventDefault());
    window.once('ready-to-show', () => { if (!window.isDestroyed()) window.showInactive(); });
    // Si la barra se cierra sola, se conserva lo que ya se escribió.
    window.on('closed', () => { if (this.windows[kind] !== window) return; this.windows[kind] = null; if (kind === 'camera' && this.active) this.setOptions({ camera: false }); if (kind === 'bar' && this.active) this.end(this.seconds, 'La grabación se cerró antes de tiempo. Se guardó lo que alcanzó a grabar.'); });
    window.webContents.on('render-process-gone', () => this.closeWindow(kind));
    void window.loadFile(page(file)).catch(() => {}); return window;
  }
  closeWindow(kind) { const window = this.windows[kind]; if (window && !window.isDestroyed()) window.destroy(); }
  begin(format) {
    if (!this.active || this.file || !['mp4', 'webm'].includes(format)) throw new Error('No se pudo empezar a grabar.');
    fs.mkdirSync(this.folder, { recursive: true }); this.name = fileName(format); this.file = fs.openSync(path.join(this.folder, this.name), 'wx'); this.started = Date.now();
    this.blocker = powerSaveBlocker.start('prevent-display-sleep'); if (!this.testMode) globalShortcut.register(STOP_KEY, () => this.stop());
    this.phase = 'recording'; this.tell();
  }
  write(data) { if (this.file === null || !(data instanceof ArrayBuffer) || !data.byteLength) return; fs.writeSync(this.file, Buffer.from(data)); this.seconds = (Date.now() - this.started) / 1000; }
  stop() { this.windows.bar?.webContents.send('recorder-stop'); }
  end(seconds, problem = '') {
    if (!this.active) return; const name = this.name, wrote = this.file !== null && !!fs.fstatSync(this.file).size; const message = problem ? String(problem).slice(0, 300) : this.problem;
    this.reset(); if (name && !wrote) fs.rmSync(path.join(this.folder, name), { force: true });
    if (wrote) { const lengths = this.lengths(), kept = Object.fromEntries(Object.entries(lengths).slice(-199)); kept[name] = Math.round(Number(seconds) || 0); try { fs.writeFileSync(this.index, JSON.stringify(kept)); } catch { /* solo falta la duración */ } }
    this.show(); this.tell({ saved: wrote ? name : '', message });
  }
  cancel() { this.reset(); this.show(); this.tell(); return this.state(); }
  reset() {
    this.phase = 'idle'; this.job = null; this.name = ''; this.zone = null; this.sources = null; if (this.file !== null) { try { fs.closeSync(this.file); } catch { /* ya cerrado */ } this.file = null; }
    if (this.blocker !== undefined) { powerSaveBlocker.stop(this.blocker); this.blocker = undefined; } if (!this.testMode) globalShortcut.unregister(STOP_KEY);
    for (const kind of Object.keys(this.windows)) { const window = this.windows[kind]; this.windows[kind] = null; if (window && !window.isDestroyed()) window.destroy(); }
  }
  dispose() { if (this.active) this.reset(); }
}
module.exports = { ScreenRecorder, fileName, checkArea, NAME };
