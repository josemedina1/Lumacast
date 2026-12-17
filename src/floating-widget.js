// Barra flotante de LumaCast: al minimizar o cerrar con la X aparece sobre la esquina izquierda
// de la barra de tareas con red y clima en vivo. Se puede arrastrar a cualquier lugar (la
// posición se recuerda), un clic despliega el menú de burbujas y doble clic abre LumaCast.
// Mientras se arrastra se convierte en un círculo con el avatar que sigue al cursor. Al soltarla
// junto al borde superior se despliega como menú horizontal centrado donde se soltó (y se puede
// volver a arrastrar a cualquier punto del borde superior); en otro lugar vuelve a ser la barra.
const { BrowserWindow, screen, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const BAR_WIDTH = 360, BAR_HEIGHT = 44, EXPANDED_HEIGHT = 268;
// Menú horizontal fijado arriba: ancho completo con etiquetas o compacto (solo iconos) en
// pantallas angostas. DOCK_EDGE: distancia al borde superior que activa el modo fijado.
const DOCK_WIDTH = 960, DOCK_COMPACT_WIDTH = 600, DOCK_HEIGHT = 60, DOCK_EDGE = 30;
// Círculo de arrastre (ventana cuadrada con el avatar al centro). DOCK_ZONE: si el centro del
// círculo queda a esta distancia del borde superior, al soltarlo se fija el menú arriba.
const ORB_SIZE = 76, DOCK_ZONE = 72;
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
// Ventana del círculo centrada en el cursor, siempre dentro de la pantalla.
function orbBounds(point, display) {
  const { bounds } = display, half = ORB_SIZE / 2;
  return {
    x: Math.round(Math.min(Math.max(point.x - half, bounds.x), bounds.x + bounds.width - ORB_SIZE)),
    y: Math.round(Math.min(Math.max(point.y - half, bounds.y), bounds.y + bounds.height - ORB_SIZE)),
    width: ORB_SIZE, height: ORB_SIZE
  };
}
function orbNearTop(point, display) { return point.y <= display.bounds.y + DOCK_ZONE; }
// Dónde queda al soltar el círculo en `point`: menú arriba, centrado en ese punto, o la barra
// con el avatar justo donde estaba el círculo.
function dropAt(point, display) {
  if (orbNearTop(point, display)) return { docked: true, bar: { x: Math.round(point.x - dockWidth(display) / 2), y: display.bounds.y } };
  return { docked: false, bar: clampBar({ x: point.x - 24, y: point.y - BAR_HEIGHT / 2 }, display) };
}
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
    this.window = null; this.expanded = false; this.flip = false; this.docked = false; this.keepTop = null; this.dragTimer = null; this.dragging = false; this.data = {};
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
    guard('widget-drag-start', () => this.dragStart());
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
    if (this.dragging) return;
    const display = this.displayFor(this.bar);
    const { flip, docked, ...bounds } = widgetBounds(display, this.expanded && !this.docked, this.bar || defaultBar(display), this.docked);
    this.flip = flip;
    this.window.setBounds(bounds);
    this.send('widget-data', { docked: this.docked });
  }
  // Arrastre: mientras se mantiene el clic la barra (o el menú fijado) se vuelve un círculo con
  // el avatar que sigue al cursor; la posición se lee en el proceso principal, así no se pierde
  // aunque el puntero salga de la ventana. Se envía la velocidad (para que el avatar se incline
  // y el círculo se estire) y si está en la zona superior (para avisar que se fijará el menú).
  dragStart() {
    if (!this.alive || this.expanded) return false;
    clearInterval(this.dragTimer);
    this.dragging = true;
    if (this.docked) { this.docked = false; this.send('widget-data', { docked: false }); }
    const follow = () => {
      const cursor = screen.getCursorScreenPoint(), display = screen.getDisplayNearestPoint(cursor);
      return { cursor, display, orb: orbBounds(cursor, display) };
    };
    const first = follow();
    this.window.setBounds(first.orb);
    let last = first.orb, velocity = { vx: 0, vy: 0 }, sent = { vx: 0, vy: 0, top: null }, lastSend = 0;
    this.dragTimer = setInterval(() => {
      if (!this.alive) return clearInterval(this.dragTimer);
      const { cursor, display, orb } = follow();
      // setBounds con tamaño fijo: con el escalado de Windows (125 %, 150 %) setPosition agranda
      // la ventana un píxel en cada paso y la barra se «alargaba sola» al moverla.
      if (orb.x !== last.x || orb.y !== last.y) this.window.setBounds(orb);
      // Velocidad suavizada (px por tick): el avatar se inclina y el círculo se estira con ella.
      velocity = { vx: (orb.x - last.x) * 0.5 + velocity.vx * 0.9, vy: (orb.y - last.y) * 0.5 + velocity.vy * 0.9 };
      const vx = Math.round(velocity.vx), vy = Math.round(velocity.vy);
      const top = orbNearTop(cursor, display);
      last = orb;
      if (top !== sent.top || (Date.now() - lastSend > 40 && (Math.abs(vx - sent.vx) > 1 || Math.abs(vy - sent.vy) > 1))) {
        sent = { vx, vy, top }; lastSend = Date.now();
        this.send('widget-data', { drag: { vx, vy, nearTop: top } });
      }
    }, 10);
    this.send('widget-data', { drag: { vx: 0, vy: 0, nearTop: orbNearTop(first.cursor, first.display) } });
    return true;
  }
  dragEnd() {
    clearInterval(this.dragTimer); this.dragTimer = null;
    const wasDragging = this.dragging; this.dragging = false;
    if (!this.alive) return null;
    if (wasDragging) {
      const [x, y] = this.window.getPosition();
      const center = { x: x + ORB_SIZE / 2, y: y + ORB_SIZE / 2 };
      const drop = dropAt(center, screen.getDisplayNearestPoint(center));
      this.bar = drop.bar; this.docked = drop.docked;
    }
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
    window.on('closed', () => { if (this.window === window) { this.window = null; this.expanded = false; this.dragging = false; clearInterval(this.keepTop); clearInterval(this.dragTimer); } });
    // Si la vista de la barra se cae o se cuelga, se crea de nuevo para que no quede una ventana invisible.
    const rebuild = () => {
      if (this.window !== window) return;
      const wasVisible = window.isVisible();
      window.destroy();
      if (wasVisible) this.show();
    };
    window.webContents.on('render-process-gone', rebuild);
    window.on('unresponsive', rebuild);
    void window.loadFile(path.join(__dirname, 'widget.html'));
    return window;
  }
  show() {
    if (this.alive && this.window.webContents.isCrashed()) this.window.destroy();
    const window = this.create();
    clearInterval(this.dragTimer); this.dragTimer = null; this.dragging = false;
    this.expanded = false; this.place();
    const reveal = () => {
      if (!this.alive || this.window !== window) return;
      window.setAlwaysOnTop(true, 'screen-saver');
      window.showInactive(); window.moveTop(); this.pushState();
      // Entrada animada: la barra emerge desde el avatar para que se note al minimizar.
      this.send('widget-data', { emerge: true });
      window.webContents.invalidate();
      // Comprobación: si Windows no la dejó visible (por ejemplo, durante la animación de
      // minimizar), se vuelve a mostrar.
      clearTimeout(this.revealCheck);
      this.revealCheck = setTimeout(() => {
        if (this.alive && this.window === window && this.shouldShow && !window.isVisible()) { window.showInactive(); window.moveTop(); }
      }, 700);
      // La barra de tareas de Windows pasa al frente al pulsarla: se reafirma la barra flotante encima.
      clearInterval(this.keepTop);
      this.keepTop = setInterval(() => { if (this.visible && !this.expanded && !this.dragTimer) { window.setAlwaysOnTop(true, 'screen-saver'); window.moveTop(); } }, 1500);
    };
    this.shouldShow = true;
    if (window.webContents.isLoading()) window.webContents.once('did-finish-load', reveal); else reveal();
  }
  hide() {
    this.shouldShow = false; clearTimeout(this.revealCheck);
    clearInterval(this.keepTop); clearInterval(this.dragTimer); this.dragTimer = null; this.dragging = false;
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
    this.shouldShow = false; clearTimeout(this.revealCheck);
    clearInterval(this.keepTop); clearInterval(this.dragTimer);
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(event, this.reposition);
    for (const name of ['widget-state', 'widget-expand', 'widget-collapse', 'widget-command', 'widget-drag-start', 'widget-drag-end']) ipcMain.removeHandler(name);
    if (this.alive) this.window.destroy();
  }
}

module.exports = { FloatingWidget, widgetBounds, orbBounds, orbNearTop, dropAt, ORB_SIZE, DOCK_ZONE, defaultBar, clampBar, nearTop, dockWidth, BAR_WIDTH, BAR_HEIGHT, EXPANDED_HEIGHT, DOCK_WIDTH, DOCK_COMPACT_WIDTH, DOCK_HEIGHT, DOCK_EDGE };
