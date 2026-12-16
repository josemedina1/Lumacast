// Barra flotante de LumaCast: al minimizar la app aparece sobre la esquina izquierda de la
// barra de tareas de Windows con red y clima en vivo; al pulsarla despliega el menú de burbujas.
const { BrowserWindow, screen, ipcMain } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const BAR_WIDTH = 360, BAR_HEIGHT = 44, EXPANDED_HEIGHT = 268;
const widgetEntry = pathToFileURL(path.join(__dirname, 'widget.html')).href;

// Ubica la barra dentro de la barra de tareas (abajo a la izquierda). Si la barra de tareas
// está oculta o en otro borde, queda justo encima del área de trabajo.
function widgetBounds(display, expanded = false) {
  const { bounds, workArea } = display;
  const taskbarHeight = bounds.y + bounds.height - (workArea.y + workArea.height);
  const width = Math.min(BAR_WIDTH, workArea.width);
  const height = expanded ? EXPANDED_HEIGHT : BAR_HEIGHT;
  const barTop = taskbarHeight >= BAR_HEIGHT - 8
    ? workArea.y + workArea.height + Math.max(0, Math.round((taskbarHeight - BAR_HEIGHT) / 2))
    : workArea.y + workArea.height - BAR_HEIGHT - 8;
  return { x: bounds.x + 8, y: barTop + BAR_HEIGHT - height, width, height };
}

class FloatingWidget {
  constructor({ onCommand, getState }) {
    Object.assign(this, { onCommand, getState });
    this.window = null; this.expanded = false; this.keepTop = null; this.data = {};
    this.reposition = () => { if (this.alive) this.window.setBounds(widgetBounds(screen.getPrimaryDisplay(), this.expanded)); };
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, this.reposition);
    const guard = (name, handler) => ipcMain.handle(name, (event, ...args) => {
      if (!this.alive || event.sender !== this.window.webContents || event.senderFrame?.url !== widgetEntry) throw new Error('Origen no autorizado.');
      return handler(...args);
    });
    guard('widget-state', () => ({ ...this.getState(), ...this.data, expanded: this.expanded }));
    guard('widget-expand', () => this.setExpanded(true));
    guard('widget-collapse', () => this.setExpanded(false));
    guard('widget-command', command => this.onCommand(String(command)));
  }
  get alive() { return !!this.window && !this.window.isDestroyed(); }
  get visible() { return this.alive && this.window.isVisible(); }
  create() {
    if (this.alive) return this.window;
    const window = new BrowserWindow({
      ...widgetBounds(screen.getPrimaryDisplay()), title: 'LumaCast · Barra flotante', show: false,
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, skipTaskbar: true,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true,
      webPreferences: { preload: path.join(__dirname, 'widget-preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    this.window = window;
    window.setAlwaysOnTop(true, 'screen-saver');
    // No aparece dentro de la pantalla que se transmite.
    window.setContentProtection(true);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.on('blur', () => { if (this.expanded) this.send('widget-close'); });
    window.on('closed', () => { if (this.window === window) { this.window = null; this.expanded = false; clearInterval(this.keepTop); } });
    void window.loadFile(path.join(__dirname, 'widget.html'));
    return window;
  }
  show() {
    const window = this.create();
    this.expanded = false; this.reposition();
    const reveal = () => {
      if (!this.alive) return;
      window.showInactive(); this.pushState();
      // La barra de tareas de Windows pasa al frente al pulsarla: se reafirma la barra flotante encima.
      clearInterval(this.keepTop);
      this.keepTop = setInterval(() => { if (this.visible && !this.expanded) { window.setAlwaysOnTop(true, 'screen-saver'); window.moveTop(); } }, 1500);
    };
    if (window.webContents.isLoading()) window.webContents.once('did-finish-load', reveal); else reveal();
  }
  hide() {
    clearInterval(this.keepTop);
    if (!this.alive) return;
    this.expanded = false; this.window.hide(); this.reposition();
  }
  setExpanded(value) {
    if (!this.alive) return false;
    this.expanded = !!value; this.reposition();
    if (this.expanded) this.window.focus();
    return this.expanded;
  }
  send(channel, payload) { if (this.alive) this.window.webContents.send(channel, payload); }
  update(part) { Object.assign(this.data, part); this.send('widget-data', part); }
  pushState() { this.send('widget-data', { ...this.getState(), ...this.data }); }
  dispose() {
    clearInterval(this.keepTop);
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(event, this.reposition);
    for (const name of ['widget-state', 'widget-expand', 'widget-collapse', 'widget-command']) ipcMain.removeHandler(name);
    if (this.alive) this.window.destroy();
  }
}

module.exports = { FloatingWidget, widgetBounds, BAR_WIDTH, BAR_HEIGHT, EXPANDED_HEIGHT };
