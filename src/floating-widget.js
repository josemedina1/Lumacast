// Barra flotante de LumaCast: al minimizar o cerrar con la X aparece sobre la esquina izquierda
// de la barra de tareas con red y clima en vivo. Se puede arrastrar a cualquier lugar (la
// posición se recuerda), un clic despliega el menú de burbujas y doble clic abre LumaCast.
// Si se suelta junto al borde superior de la pantalla se convierte en un menú horizontal con
// las herramientas a la vista; al arrastrarla de nuevo vuelve a ser la barra compacta.
const { BrowserWindow, screen, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const BAR_WIDTH = 360, BAR_HEIGHT = 44, EXPANDED_HEIGHT = 268;
// Menú horizontal fijado arriba: ancho completo con etiquetas o compacto (solo iconos) en
// pantallas angostas. DOCK_EDGE: distancia al borde superior que activa el modo fijado.
const DOCK_WIDTH = 960, DOCK_COMPACT_WIDTH = 600, DOCK_HEIGHT = 60, DOCK_EDGE = 30;
const widgetEntry = pathToFileURL(path.join(__dirname, 'widget.html')).href;

// Posición predeterminada de la barra (esquina superior izquierda de la barra, en DIP): dentro
// de la barra de tareas, abajo a la izquierda. Si está oculta o en otro borde, sobre el área de trabajo.
function defaultBar(display) {
  const { bounds, workArea } = display;
  const taskbarHeight = bounds.y + bounds.height - (workArea.y + workArea.height);
  const y = taskbarHeight >= BAR_HEIGHT - 8
    ? workArea.y + workArea.height + Math.max(0, Math.round((taskbarHeight - BAR_HEIGHT) / 2))
    : workArea.y + workArea.height - BAR_HEIGHT - 8;
  return { x: bounds.x + 8, y };
}
// Mantiene la barra completa dentro de la pantalla.
function clampBar(bar, display) {
  const { bounds } = display, width = Math.min(BAR_WIDTH, bounds.width);
  return {
    x: Math.round(Math.min(Math.max(bar.x, bounds.x), bounds.x + bounds.width - width)),
    y: Math.round(Math.min(Math.max(bar.y, bounds.y), bounds.y + bounds.height - BAR_HEIGHT))
  };
}
// Ventana para la barra en `bar`. Expandida crece hacia arriba; si no cabe (barra cerca del
// borde superior), crece hacia abajo y las burbujas se despliegan bajo la barra (flip).
function dockWidth(display) { return display.bounds.width >= DOCK_WIDTH + 160 ? DOCK_WIDTH : Math.min(DOCK_COMPACT_WIDTH, display.bounds.width); }
function nearTop(bar, display) { return bar.y <= display.bounds.y + DOCK_EDGE; }
function widgetBounds(display, expanded = false, bar = defaultBar(display), docked = false) {
  if (docked) {
    const width = dockWidth(display), { bounds } = display;
    const x = Math.round(Math.min(Math.max(bar.x, bounds.x), bounds.x + bounds.width - width));
    return { x, y: bounds.y + 2, width, height: DOCK_HEIGHT, flip: false, docked: true };
  }
  const { x, y } = clampBar(bar, display);
  const width = Math.min(BAR_WIDTH, display.bounds.width);
  if (!expanded) return { x, y, width, height: BAR_HEIGHT, flip: false };
  const flip = y + BAR_HEIGHT - EXPANDED_HEIGHT < display.bounds.y;
  return { x, y: flip ? y : y + BAR_HEIGHT - EXPANDED_HEIGHT, width, height: EXPANDED_HEIGHT, flip };
}

class FloatingWidget {
  constructor({ onCommand, getState, positionFile = null }) {
    Object.assign(this, { onCommand, getState, positionFile });
    this.window = null; this.expanded = false; this.flip = false; this.docked = false; this.keepTop = null; this.dragTimer = null; this.data = {};
    const saved = this.loadPosition();
    this.bar = saved && { x: saved.x, y: saved.y }; this.docked = !!saved?.docked;
    this.reposition = () => { if (this.alive) this.place(); };
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, this.reposition);
    const guard = (name, handler) => ipcMain.handle(name, (event, ...args) => {
      if (!this.alive || event.sender !== this.window.webContents || event.senderFrame?.url !== widgetEntry) throw new Error('Origen no autorizado.');
      return handler(...args);
    });
    guard('widget-state', () => ({ ...this.getState(), ...this.data, expanded: this.expanded, docked: this.docked }));
    guard('widget-expand', () => this.setExpanded(true));
    guard('widget-collapse', () => this.setExpanded(false));
    guard('widget-command', command => this.onCommand(String(command)));
    guard('widget-drag-start', offset => this.dragStart(offset));
    guard('widget-drag-end', () => this.dragEnd());
  }
  get alive() { return !!this.window && !this.window.isDestroyed(); }
  get visible() { return this.alive && this.window.isVisible(); }
  // ---- Posición ----
  loadPosition() {
    try { const value = JSON.parse(fs.readFileSync(this.positionFile, 'utf8')); return Number.isFinite(value.x) && Number.isFinite(value.y) ? { x: value.x, y: value.y, docked: value.docked === true } : null; }
    catch { return null; }
  }
  savePosition() {
    if (!this.positionFile) return;
    try { fs.mkdirSync(path.dirname(this.positionFile), { recursive: true }); fs.writeFileSync(this.positionFile, JSON.stringify({ ...this.bar, docked: this.docked })); } catch {}
  }
  resetPosition() {
    this.bar = null; this.docked = false;
    try { if (this.positionFile) fs.rmSync(this.positionFile, { force: true }); } catch {}
    this.reposition();
  }
  displayFor(bar) { return bar ? screen.getDisplayMatching({ x: bar.x, y: bar.y, width: BAR_WIDTH, height: BAR_HEIGHT }) : screen.getPrimaryDisplay(); }
  place() {
    const display = this.displayFor(this.bar);
    const { flip, docked, ...bounds } = widgetBounds(display, this.expanded && !this.docked, this.bar || defaultBar(display), this.docked);
    this.flip = flip;
    this.window.setBounds(bounds);
    this.send('widget-data', { docked: this.docked });
  }
  // Arrastre: mientras se mantiene el clic, la barra sigue al cursor (posición leída en el
  // proceso principal, así no se pierde aunque el puntero salga de la ventana).
  // Durante el arrastre se envía al pingüino la velocidad horizontal (para que se incline) y si
  // la barra está junto al borde superior (para avisar que al soltar se desplegará el menú).
  dragStart({ x = 0, y = 0 } = {}) {
    if (!this.alive || this.expanded) return false;
    clearInterval(this.dragTimer);
    let offset = { x: Math.max(0, Math.min(BAR_WIDTH, Number(x) || 0)), y: Math.max(0, Math.min(BAR_HEIGHT, Number(y) || 0)) };
    if (this.docked) {
      // Al despegarla del borde vuelve a ser la barra compacta, con el pingüino bajo el cursor.
      this.docked = false; offset = { x: 24, y: 22 };
      const cursor = screen.getCursorScreenPoint();
      this.bar = clampBar({ x: cursor.x - offset.x, y: cursor.y - offset.y }, screen.getDisplayNearestPoint(cursor));
      this.place();
    }
    let last = null, sent = { vx: 0, top: false }, lastSend = 0;
    this.dragTimer = setInterval(() => {
      if (!this.alive) return clearInterval(this.dragTimer);
      const cursor = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursor);
      const bar = clampBar({ x: cursor.x - offset.x, y: cursor.y - offset.y }, display);
      this.window.setPosition(bar.x, bar.y);
      const vx = last ? Math.round((bar.x - last.x) * 0.6 + sent.vx * 0.4) : 0, top = nearTop(bar, display);
      last = bar;
      if (Date.now() - lastSend > 40 && (Math.abs(vx - sent.vx) > 1 || top !== sent.top)) {
        sent = { vx, top }; lastSend = Date.now();
        this.send('widget-data', { drag: { vx, nearTop: top } });
      }
    }, 10);
    return true;
  }
  dragEnd() {
    clearInterval(this.dragTimer); this.dragTimer = null;
    if (!this.alive) return null;
    const [x, y] = this.window.getPosition();
    const display = this.displayFor({ x, y });
    this.bar = clampBar({ x, y }, display);
    this.docked = nearTop(this.bar, display);
    this.place(); this.savePosition();
    return { ...this.bar, docked: this.docked };
  }
  // ---- Ventana ----
  create() {
    if (this.alive) return this.window;
    const display = this.displayFor(this.bar);
    const { flip, docked, ...bounds } = widgetBounds(display, false, this.bar || defaultBar(display), this.docked);
    const window = new BrowserWindow({
      ...bounds, title: 'LumaCast · Barra flotante', show: false,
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
    window.on('closed', () => { if (this.window === window) { this.window = null; this.expanded = false; clearInterval(this.keepTop); clearInterval(this.dragTimer); } });
    void window.loadFile(path.join(__dirname, 'widget.html'));
    return window;
  }
  show() {
    const window = this.create();
    this.expanded = false; this.place();
    const reveal = () => {
      if (!this.alive) return;
      window.showInactive(); this.pushState();
      // La barra de tareas de Windows pasa al frente al pulsarla: se reafirma la barra flotante encima.
      clearInterval(this.keepTop);
      this.keepTop = setInterval(() => { if (this.visible && !this.expanded && !this.dragTimer) { window.setAlwaysOnTop(true, 'screen-saver'); window.moveTop(); } }, 1500);
    };
    if (window.webContents.isLoading()) window.webContents.once('did-finish-load', reveal); else reveal();
  }
  hide() {
    clearInterval(this.keepTop); clearInterval(this.dragTimer); this.dragTimer = null;
    if (!this.alive) return;
    this.expanded = false; this.window.hide(); this.place();
  }
  setExpanded(value) {
    if (!this.alive) return { expanded: false, flip: false };
    if (this.docked) return { expanded: false, flip: false, docked: true };
    this.expanded = !!value; this.place();
    if (this.expanded) this.window.focus();
    return { expanded: this.expanded, flip: this.flip };
  }
  send(channel, payload) { if (this.alive) this.window.webContents.send(channel, payload); }
  update(part) { Object.assign(this.data, part); this.send('widget-data', part); }
  pushState() { this.send('widget-data', { ...this.getState(), ...this.data, docked: this.docked }); }
  dispose() {
    clearInterval(this.keepTop); clearInterval(this.dragTimer);
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(event, this.reposition);
    for (const name of ['widget-state', 'widget-expand', 'widget-collapse', 'widget-command', 'widget-drag-start', 'widget-drag-end']) ipcMain.removeHandler(name);
    if (this.alive) this.window.destroy();
  }
}

module.exports = { FloatingWidget, widgetBounds, defaultBar, clampBar, nearTop, dockWidth, BAR_WIDTH, BAR_HEIGHT, EXPANDED_HEIGHT, DOCK_WIDTH, DOCK_COMPACT_WIDTH, DOCK_HEIGHT, DOCK_EDGE };
