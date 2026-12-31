// Dock del escritorio: una barra de accesos directos (programas, archivos y carpetas) en un borde de
// la pantalla, al estilo del Dock de macOS. Solo aparece si se activa en Configuraciones. Se guarda
// en dock.json (rutas y nombres; los iconos se piden a Windows y se guardan en memoria).
const { BrowserWindow, screen, ipcMain, shell, dialog, Menu, app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { coversDisplay, shared: helper } = require('./helper-host');

const EDGES = ['bottom', 'top', 'left', 'right'];
const MAX_ITEMS = 40;
const CELL = 60, PAD = 12, ROOM = 30; // celda por ícono, borde interno y espacio para agrandarse
const DEFAULTS = { enabled: false, edge: 'bottom', autoHide: false, items: [] };
const SKIP_APPS = /(uninstall|desinstal|readme|l[ée]ame|help|ayuda|documentation|documentaci[oó]n|release notes|license|licencia|website|sitio web|\bweb\b)/i;

function normalize(input) {
  const data = { ...DEFAULTS, ...(input && typeof input === 'object' ? input : {}) };
  const items = [], seen = new Set();
  for (const item of Array.isArray(data.items) ? data.items : []) {
    if (!item || typeof item.path !== 'string' || !path.isAbsolute(item.path) || seen.has(item.path.toLowerCase())) continue;
    seen.add(item.path.toLowerCase());
    items.push({ id: /^[0-9a-f-]{36}$/.test(item.id) ? item.id : crypto.randomUUID(), path: item.path, name: String(item.name || nameOf(item.path)).slice(0, 80) });
    if (items.length >= MAX_ITEMS) break;
  }
  return { enabled: data.enabled === true, edge: EDGES.includes(data.edge) ? data.edge : 'bottom', autoHide: data.autoHide === true, seeded: data.seeded === true, items };
}
// Nombre visible: el del acceso directo o archivo sin extensión (las carpetas, completas).
function nameOf(file) {
  const base = path.basename(file) || file;
  return /\.(lnk|exe|url|appref-ms)$/i.test(base) ? base.replace(/\.[^.]+$/, '') : base;
}
// Medidas de la ventana del dock en el borde elegido (centrada, dentro del área de trabajo).
function dockBounds(area, edge, count) {
  const vertical = edge === 'left' || edge === 'right';
  const space = (vertical ? area.height : area.width) - 24;
  const length = Math.min(space, (count + 1) * CELL + PAD * 2 + 14);
  const thickness = CELL + PAD * 2 + ROOM;
  const along = Math.round((vertical ? area.y + (area.height - length) / 2 : area.x + (area.width - length) / 2));
  if (edge === 'bottom') return { x: along, y: area.y + area.height - thickness, width: length, height: thickness };
  if (edge === 'top') return { x: along, y: area.y, width: length, height: thickness };
  if (edge === 'left') return { x: area.x, y: along, width: thickness, height: length };
  return { x: area.x + area.width - thickness, y: along, width: thickness, height: length };
}
// Programas del menú Inicio (todos los usuarios y el usuario actual), sin desinstaladores ni ayudas.
function startMenuApps() {
  const roots = [path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'), path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs')];
  const found = new Map();
  const walk = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 3) walk(full, depth + 1);
      else if (entry.isFile() && /\.(lnk|url)$/i.test(entry.name)) {
        const name = nameOf(full);
        if (!SKIP_APPS.test(name) && !found.has(name.toLowerCase())) found.set(name.toLowerCase(), { path: full, name });
      }
    }
  };
  for (const root of roots) walk(root, 0);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

class DesktopDock {
  constructor({ file, onChange = () => {}, onSettings = () => {}, powershell, script, testMode = false }) {
    this.file = file; this.onChange = onChange; this.onSettings = onSettings;
    this.powershell = powershell; this.script = script; this.testMode = testMode;
    this.icons = new Map(); this.win = null; this.shown = false;
    try { this.data = normalize(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { this.data = normalize(null); }
    // Con un juego o video a pantalla completa en su pantalla, el dock se aparta.
    this.fullscreenChanged = change => {
      const win = this.win; if (!win || win.isDestroyed()) return;
      this.covered = coversDisplay(change, win.getBounds(), screen);
      if (this.covered) win.hide(); else if (this.ready && !win.isVisible()) win.showInactive();
    };
    this.reposition = () => this.place();
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, this.reposition);
    const own = event => this.win && !this.win.isDestroyed() && event.sender === this.win.webContents;
    const on = (name, handler) => ipcMain.handle(name, (event, ...args) => { if (!own(event)) throw new Error('Origen no autorizado.'); return handler(...args); });
    on('dock-get', () => this.view());
    on('dock-open', id => this.open(id));
    on('dock-menu', id => this.itemMenu(id));
    on('dock-add-menu', () => this.addMenu());
    on('dock-drop', paths => this.addPaths(Array.isArray(paths) ? paths : []));
    on('dock-move', (id, index) => this.move(id, index));
    on('dock-mouse', inside => { if (this.win && !this.win.isDestroyed()) this.win.setIgnoreMouseEvents(!inside, { forward: true }); });
    if (this.data.enabled) app.whenReady().then(() => this.show());
  }
  // ---- Estado ----
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.data, null, 2)); fs.renameSync(this.file + '.tmp', this.file);
  }
  async state() {
    await this.loadIcons();
    return { enabled: this.data.enabled, edge: this.data.edge, autoHide: this.data.autoHide, items: this.data.items.map(item => ({ id: item.id, name: item.name, path: item.path, icon: this.icons.get(item.path) || '', missing: !fs.existsSync(item.path) })) };
  }
  async view() { const state = await this.state(); return { ...state, items: state.items.map(({ path: _path, ...item }) => item) }; }
  async changed() {
    this.save();
    if (this.data.enabled) this.show(); else this.hide();
    const state = await this.state();
    if (this.win && !this.win.isDestroyed()) this.win.webContents.send('dock-state', { ...state, items: state.items.map(({ path: _path, ...item }) => item) });
    this.onChange(state);
    return state;
  }
  async update(changes = {}) {
    if (typeof changes.enabled === 'boolean') {
      this.data.enabled = changes.enabled;
      // Primera vez: se llena con programas comunes que tenga el equipo.
      if (changes.enabled && !this.data.items.length && !this.data.seeded) this.seed();
    }
    if (EDGES.includes(changes.edge)) this.data.edge = changes.edge;
    if (typeof changes.autoHide === 'boolean') this.data.autoHide = changes.autoHide;
    return this.changed();
  }
  seed() {
    this.data.seeded = true;
    const wanted = ['Explorador de archivos', 'File Explorer', 'Google Chrome', 'Microsoft Edge', 'Outlook', 'Outlook (classic)', 'Word', 'Excel', 'PowerPoint', 'Microsoft Teams', 'Teams', 'Calculadora'];
    const apps = startMenuApps(), picked = [];
    for (const name of wanted) { const app_ = apps.find(item => item.name.toLowerCase() === name.toLowerCase()); if (app_ && !picked.some(item => item.name === app_.name)) picked.push(app_); }
    const explorer = path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
    if (!picked.some(item => /explor/i.test(item.name)) && fs.existsSync(explorer)) picked.unshift({ path: explorer, name: 'Explorador de archivos' });
    for (const item of picked.slice(0, 8)) this.data.items.push({ id: crypto.randomUUID(), path: item.path, name: item.name });
  }
  async addPaths(paths, names = {}) {
    let added = 0;
    for (const raw of paths.slice(0, MAX_ITEMS)) {
      const file = String(raw || '');
      if (!path.isAbsolute(file) || !fs.existsSync(file) || this.data.items.length >= MAX_ITEMS) continue;
      if (this.data.items.some(item => item.path.toLowerCase() === file.toLowerCase())) continue;
      this.data.items.push({ id: crypto.randomUUID(), path: file, name: names[file] || nameOf(file) }); added++;
    }
    await this.changed();
    return { added, full: this.data.items.length >= MAX_ITEMS };
  }
  // Agregar desde los programas del menú Inicio (solo rutas de esa lista).
  async addApps(selected) {
    const apps = new Map(startMenuApps().map(item => [item.path, item.name]));
    const paths = (Array.isArray(selected) ? selected : []).filter(file => apps.has(file));
    return this.addPaths(paths, Object.fromEntries(paths.map(file => [file, apps.get(file)])));
  }
  async remove(id) { this.data.items = this.data.items.filter(item => item.id !== id); return this.changed(); }
  async rename(id, name) { const item = this.data.items.find(entry => entry.id === id); const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80); if (item && clean) item.name = clean; return this.changed(); }
  async move(id, index) {
    const from = this.data.items.findIndex(item => item.id === id);
    if (from < 0 || !Number.isInteger(index)) return this.state();
    const [item] = this.data.items.splice(from, 1);
    this.data.items.splice(Math.max(0, Math.min(this.data.items.length, index)), 0, item);
    return this.changed();
  }
  async pick(kind) {
    const parent = BrowserWindow.getFocusedWindow() || undefined;
    const result = await dialog.showOpenDialog(parent, kind === 'folder'
      ? { title: 'Agregar carpetas al dock', buttonLabel: 'Agregar', properties: ['openDirectory', 'multiSelections'] }
      : { title: 'Agregar programas o archivos al dock', buttonLabel: 'Agregar', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Programas y accesos directos', extensions: ['exe', 'lnk', 'url', 'bat', 'cmd', 'msc'] }, { name: 'Todos los archivos', extensions: ['*'] }] });
    if (result.canceled) return { added: 0 };
    return this.addPaths(result.filePaths);
  }
  // ---- Iconos (Windows los entrega en 96 px; si falla, el ícono chico de Electron) ----
  loadIcons() { return this.readIcons(this.data.items.map(item => item.path)); }
  // Iconos de las apps instaladas (solo rutas del menú Inicio), por tandas para que vayan apareciendo.
  // Se guardan en el equipo: la próxima vez la lista abre con sus iconos puestos.
  async appIcons(paths) {
    const cache = this.file.replace(/\.json$/, '') + '-iconos.json';
    if (!this.cached) { this.cached = true; try { for (const [file, icon] of Object.entries(JSON.parse(fs.readFileSync(cache, 'utf8')))) if (!this.icons.has(file) && /^data:image\/png;base64,/.test(icon)) this.icons.set(file, icon); } catch { /* primera vez */ } }
    const known = new Set(startMenuApps().map(item => item.path)), wanted = (Array.isArray(paths) ? paths : []).filter(file => known.has(file)).slice(0, 120), fresh = wanted.some(file => !this.icons.has(file));
    await this.readIcons(wanted);
    if (fresh) { try { fs.writeFileSync(cache, JSON.stringify(Object.fromEntries([...known].filter(file => this.icons.get(file)).map(file => [file, this.icons.get(file)])))); } catch { /* solo tarda más la próxima vez */ } }
    return Object.fromEntries(wanted.map(file => [file, this.icons.get(file) || '']));
  }
  async readIcons(files) {
    const missing = files.filter(file => !this.icons.has(file) && fs.existsSync(file));
    if (!missing.length) return;
    const list = path.join(app.getPath('temp'), 'lumacast-dock-' + crypto.randomUUID() + '.txt');
    try {
      fs.writeFileSync(list, missing.join('\r\n'), 'utf8');
      const out = await new Promise(resolve => execFile(this.powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.script, '-List', list], { windowsHide: true, timeout: 30000, maxBuffer: 32 * 1024 * 1024 }, (_error, stdout) => resolve(String(stdout || ''))));
      let data = {}; try { data = JSON.parse(out.trim().split(/\r?\n/).pop() || '{}'); } catch {}
      for (const file of missing) if (data[file]) this.icons.set(file, 'data:image/png;base64,' + data[file]);
    } finally { fs.rm(list, { force: true }, () => {}); }
    for (const file of missing) if (!this.icons.has(file)) { try { this.icons.set(file, (await app.getFileIcon(file, { size: 'large' })).toDataURL()); } catch { this.icons.set(file, ''); } }
  }
  // ---- Acciones desde el dock ----
  async open(id) {
    const item = this.data.items.find(entry => entry.id === id);
    if (!item) return { ok: false };
    if (this.testMode) return { ok: true, simulated: true, path: item.path };
    const error = await shell.openPath(item.path);
    return error ? { ok: false, message: 'No se pudo abrir «' + item.name + '». ' + error } : { ok: true };
  }
  itemMenu(id) {
    const index = this.data.items.findIndex(entry => entry.id === id), item = this.data.items[index];
    if (!item) return;
    const vertical = this.data.edge === 'left' || this.data.edge === 'right';
    Menu.buildFromTemplate([
      { label: 'Abrir', click: () => void this.open(id) },
      { label: 'Abrir ubicación del archivo', enabled: fs.existsSync(item.path), click: () => shell.showItemInFolder(item.path) },
      { type: 'separator' },
      { label: vertical ? 'Mover arriba' : 'Mover a la izquierda', enabled: index > 0, click: () => void this.move(id, index - 1) },
      { label: vertical ? 'Mover abajo' : 'Mover a la derecha', enabled: index < this.data.items.length - 1, click: () => void this.move(id, index + 1) },
      { type: 'separator' },
      { label: 'Quitar del dock', click: () => void this.remove(id) },
      { label: 'Configurar dock…', click: () => this.onSettings() }
    ]).popup({ window: this.win });
  }
  addMenu() {
    Menu.buildFromTemplate([
      { label: 'Agregar una app instalada…', click: () => this.onSettings('apps') },
      { label: 'Agregar programa o archivo…', click: () => void this.pick('file') },
      { label: 'Agregar carpeta…', click: () => void this.pick('folder') },
      { type: 'separator' },
      { label: 'Configurar dock…', click: () => this.onSettings() }
    ]).popup({ window: this.win });
  }
  // ---- Ventana ----
  area() { return screen.getPrimaryDisplay().workArea; }
  place() {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.setBounds(dockBounds(this.area(), this.data.edge, this.data.items.length));
  }
  show() {
    if (this.win && !this.win.isDestroyed()) { this.place(); return; }
    const win = new BrowserWindow({
      ...dockBounds(this.area(), this.data.edge, this.data.items.length), show: false, title: 'LumaCast · Dock',
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, skipTaskbar: true,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true,
      webPreferences: { preload: path.join(__dirname, 'dock-preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    this.win = win;
    win.setIgnoreMouseEvents(true, { forward: true });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.once('ready-to-show', () => { if (!win.isDestroyed()) { this.ready = true; this.place(); if (!this.covered) win.showInactive(); } });
    if (process.platform === 'win32') helper.watchFullscreen(this.fullscreenChanged);
    win.on('closed', () => { if (this.win === win) this.win = null; });
    void win.loadFile(path.join(__dirname, 'dock.html'));
  }
  hide() { helper.unwatchFullscreen(this.fullscreenChanged); this.covered = this.ready = false; const win = this.win; this.win = null; if (win && !win.isDestroyed()) win.destroy(); }
  dispose() { this.hide(); for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(event, this.reposition); }
}

module.exports = { DesktopDock, dockBounds, normalize, nameOf, startMenuApps, EDGES, MAX_ITEMS };
