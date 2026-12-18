// Barra flotante de LumaCast: al minimizar o cerrar con la X aparece sobre la esquina izquierda
// de la barra de tareas con red y clima en vivo. Se puede arrastrar a cualquier lugar (la
// posición se recuerda), un clic despliega el menú de burbujas y doble clic abre LumaCast.
// Mientras se arrastra se convierte en un círculo con el avatar que sigue al cursor. Al soltarla
// junto al borde superior se despliega como menú horizontal centrado donde se soltó (y se puede
// volver a arrastrar a cualquier punto del borde superior); en otro lugar vuelve a ser la barra.
const { BrowserWindow, screen, ipcMain, desktopCapturer } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Barra: red en vivo a la izquierda, avatar pequeño al centro y clima a la derecha.
// AVATAR_X: centro del avatar dentro de la barra (para dejarla donde estaba el círculo).
const BAR_WIDTH = 320, BAR_HEIGHT = 40, EXPANDED_HEIGHT = 232, AVATAR_X = 160;
// Avatar flotante con el menú abierto: margen bajo (o sobre) el avatar para que su resplandor y su
// sombra no queden cortados por el borde de la ventana. Múltiplo de 4 (rejilla de píxeles a 125 %).
const FLOAT_PAD = 12;
// Menú horizontal fijado arriba: ancho completo con etiquetas o compacto (solo iconos) en
// pantallas angostas. DOCK_EDGE: distancia al borde superior que activa el modo fijado.
const DOCK_WIDTH = 840, DOCK_COMPACT_WIDTH = 500, DOCK_HEIGHT = 48, DOCK_EDGE = 30, DOCK_TOP = 4;
// Círculo de arrastre (ventana cuadrada con el avatar al centro). DOCK_ZONE: si el centro del
// círculo queda a esta distancia del borde superior, al soltarlo se fija el menú arriba.
const ORB_SIZE = 60, DOCK_ZONE = 56;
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
// ---- Sacudidas y lanzamientos (juego) ----
// Sacudir: cambios de dirección rápidos y seguidos mientras se arrastra. Nivel 1 = el avatar
// reclama («¡Suéltame!»); nivel 2 = más de 3 s seguidos: al soltarlo queda mareado.
const SHAKE_SPEED = 8, SHAKE_WINDOW = 700, SHAKE_GRACE = 500, SHAKE_TALK = 2000, SHAKE_DIZZY = 3000;
// Globo de texto: ventana aparte, transparente y sin clics, que acompaña al avatar (así el círculo
// nunca cambia de tamaño mientras se arrastra: sin parpadeos ni saltos).
const SHOUT_WIDTH = 190, SHOUT_HEIGHT = 46, SHOUT_TEXTS = ['¡Suéltame!', '¡No me sacudas!', '¡Ayudaaa!', '¡Me mareo!'];
// Ayuda al pasar el mouse (dos etiquetas blancas).
const HINT_WIDTH = 210, HINT_HEIGHT = 74;
const SHOUT_PAD = 0;
function shakeTracker() {
  let sign = { x: 0, y: 0 }, flips = [], since = 0, lastFlip = 0, peak = 0;
  return {
    step(velocity, now) {
      for (const axis of ['x', 'y']) {
        const value = axis === 'x' ? velocity.vx : velocity.vy;
        if (Math.abs(value) < SHAKE_SPEED) continue;
        const next = Math.sign(value);
        if (sign[axis] && next !== sign[axis]) { flips.push(now); lastFlip = now; }
        sign[axis] = next;
      }
      flips = flips.filter(time => now - time <= SHAKE_WINDOW);
      const shaking = flips.length >= 2;
      if (shaking && !since) since = now;
      if (!shaking && since && now - lastFlip > SHAKE_GRACE) since = 0;
      const level = !since ? 0 : now - since >= SHAKE_DIZZY ? 2 : now - since >= SHAKE_TALK ? 1 : 0;
      peak = Math.max(peak, level);
      return level;
    },
    // Mareado al soltar: llegó a 3 s y seguía sacudiendo hace poco.
    dizzy(now) { return peak >= 2 && now - lastFlip <= 900; }
  };
}
// Lanzamiento: velocidad del cursor en los últimos ~120 ms (px/ms). Si va rápido hacia un costado,
// el avatar vuela hasta ese borde y queda pegado como un chicle.
const THROW_SPEED = 1.3, THROW_WINDOW = 120;
function throwSide(samples, now, display) {
  // Últimos ~120 ms antes de la última lectura (soltar justo después de moverla). Mientras se
  // arrastra se lee en cada cuadro aunque el cursor no se mueva: si se detuvo, la velocidad es 0.
  const end = samples[samples.length - 1];
  if (!end || now - end.t > 150) return null;
  const recent = samples.filter(sample => end.t - sample.t <= THROW_WINDOW);
  if (recent.length < 2) return null;
  const first = recent[0], last = recent[recent.length - 1], dt = Math.max(16, last.t - first.t);
  const vx = (last.x - first.x) / dt, vy = (last.y - first.y) / dt;
  if (Math.abs(vx) < THROW_SPEED || Math.abs(vx) < Math.abs(vy) * 0.9) return null;
  const { bounds } = display;
  if (last.x <= bounds.x || last.x >= bounds.x + bounds.width) return null;
  return { side: vx > 0 ? 'right' : 'left', vx, vy };
}
function orbNearTop(point, display) { return point.y <= display.bounds.y + DOCK_ZONE; }
// Dónde queda al soltar el círculo en `point` (el cursor): menú arriba, centrado en ese punto;
// sobre la barra de tareas, la barra queda completa dentro de ella; en otro lugar, la barra con
// el avatar justo donde estaba el círculo.
// ¿La barra está sobre la barra de tareas (abajo)? Ahí se muestra completa, con red y clima;
// en cualquier otro lugar de la pantalla queda solo el avatar en su círculo (modo flotante).
function onTaskbar(bar, display) {
  // Con la barra de tareas oculta, su lugar es el borde inferior del área de trabajo.
  return bar.y >= defaultBar(display).y - 4;
}
function dropAt(point, display) {
  if (orbNearTop(point, display)) {
    const width = dockWidth(display), { bounds } = display;
    const x = Math.round(Math.min(Math.max(point.x - width / 2, bounds.x), bounds.x + bounds.width - width));
    return { docked: true, bar: { x, y: bounds.y } };
  }
  const { workArea } = display, workBottom = workArea.y + workArea.height;
  // Sobre la barra de tareas: la barra completa queda entera dentro de ella.
  const taskbar = display.bounds.y + display.bounds.height - workBottom > 0;
  if (taskbar ? point.y >= workBottom - 4 : point.y >= workBottom - BAR_HEIGHT / 2 - 8) {
    const bar = clampBar({ x: point.x - AVATAR_X, y: point.y - BAR_HEIGHT / 2 }, display);
    bar.y = defaultBar(display).y;
    return { docked: false, bar };
  }
  // En otro lugar: solo el avatar, justo donde se soltó (la barra se guarda sin recortar para que
  // el círculo pueda quedar pegado a cualquier borde).
  return { docked: false, bar: { x: Math.round(point.x - AVATAR_X), y: Math.round(point.y - BAR_HEIGHT / 2) } };
}
// ---- Fondo adaptativo ----
// Brillo del fondo detrás de la barra a partir de píxeles BGRA: promedio y dispersión (0 a 1).
function backdropStats(bitmap) {
  let sum = 0, squares = 0, count = 0;
  for (let i = 0; i + 3 < bitmap.length; i += 4) {
    const value = (0.0722 * bitmap[i] + 0.7152 * bitmap[i + 1] + 0.2126 * bitmap[i + 2]) / 255;
    sum += value; squares += value * value; count++;
  }
  if (!count) return null;
  const mean = sum / count;
  return { mean, spread: Math.sqrt(Math.max(0, squares / count - mean * mean)) };
}
// Modo según el fondo: «light» (claro y parejo: sin fondo, letras oscuras), «dark» (oscuro y
// parejo: sin fondo, letras claras) o «mixed» (con detalle o intermedio: fondo oscuro al 70 %
// y letras claras). El modo actual tiene un margen para no parpadear en el límite.
function backdropMode(stats, current = null) {
  if (!stats) return current || 'mixed';
  const margin = 0.04, busy = stats.spread > 0.2 + (current === 'mixed' ? -margin : margin);
  if (busy) return 'mixed';
  if (stats.mean >= 0.62 - (current === 'light' ? margin : 0)) return 'light';
  if (stats.mean <= 0.34 + (current === 'dark' ? margin : 0)) return 'dark';
  return 'mixed';
}
// Con escalado de Windows (125 %, 150 %…) una posición en DIP puede caer entre dos píxeles y
// Windows redondea cada borde por separado: la ventana queda 1 px más grande o más chica.
// Las posiciones finales se ajustan a la rejilla en que DIP y píxeles coinciden (cada 4 DIP a 125 %).
function pixelStep(scale = 1) {
  for (let step = 1; step <= 8; step++) if (Math.abs(step * scale - Math.round(step * scale)) < 0.001) return step;
  return 1;
}
function alignToPixels(rect, display) {
  const step = pixelStep(display.scaleFactor), { bounds } = display;
  const snap = (value, origin, size, limit) => Math.min(Math.max(origin + Math.round((value - origin) / step) * step, origin), origin + Math.floor((limit - size) / step) * step);
  return { ...rect, x: snap(rect.x, bounds.x, rect.width, bounds.width), y: snap(rect.y, bounds.y, rect.height, bounds.height) };
}
// Menú de burbujas del avatar flotante: el avatar no se mueve de donde está. La ventana se acomoda
// dentro de la pantalla y orbX dice dónde queda el avatar en ella; junto a un costado, las burbujas
// se abren hacia el lado libre (widget.js).
function floatingMenuBounds(bar, display, width) {
  const orb = orbBounds({ x: bar.x + AVATAR_X, y: bar.y + BAR_HEIGHT / 2 }, display), { bounds } = display;
  const cx = orb.x + ORB_SIZE / 2, cy = orb.y + ORB_SIZE / 2;
  const x = Math.round(Math.min(Math.max(cx - width / 2, bounds.x), bounds.x + bounds.width - width));
  const flip = cy + BAR_HEIGHT / 2 + FLOAT_PAD - EXPANDED_HEIGHT < bounds.y;
  // El avatar (42 px) queda a 11 px del borde de abajo (o de arriba si se abre hacia abajo): widget.css.
  const edge = 21 + FLOAT_PAD - 1;
  const y = Math.round(flip ? cy - edge : cy + edge - EXPANDED_HEIGHT);
  return { x, y, width, height: EXPANDED_HEIGHT, flip, floating: true, orbX: cx - x };
}
function widgetBounds(display, expanded = false, bar = defaultBar(display), docked = false) {
  if (docked) {
    const width = dockWidth(display), { bounds } = display;
    const x = Math.round(Math.min(Math.max(bar.x, bounds.x), bounds.x + bounds.width - width));
    return { x, y: bounds.y + DOCK_TOP, width, height: DOCK_HEIGHT, flip: false, docked: true };
  }
  const floating = !onTaskbar(bar, display);
  // Flotante y cerrada: solo el círculo con el avatar, centrado donde estaba el avatar.
  if (floating && !expanded) return { ...orbBounds({ x: bar.x + AVATAR_X, y: bar.y + BAR_HEIGHT / 2 }, display), flip: false, floating: true };
  const { x, y } = clampBar(bar, display);
  const width = Math.min(BAR_WIDTH, display.bounds.width);
  if (!expanded) return { x, y, width, height: BAR_HEIGHT, flip: false };
  if (floating) return floatingMenuBounds(bar, display, width);
  const pad = floating ? FLOAT_PAD : 0;
  const flip = y + BAR_HEIGHT + pad - EXPANDED_HEIGHT < display.bounds.y;
  return { x, y: flip ? Math.max(display.bounds.y, y - pad) : y + BAR_HEIGHT + pad - EXPANDED_HEIGHT, width, height: EXPANDED_HEIGHT, flip, ...(floating ? { floating: true } : {}) };
}

// Proceso aparte que lee el brillo del fondo detrás de la barra (src/native/backdrop-sampler.ps1).
// Capturar la pantalla desde Electron detenía el proceso principal cerca de un segundo y el
// arrastre se trababa; así solo se copia el rectángulo de la barra y fuera del proceso principal.
class BackdropSampler {
  constructor() { this.child = null; this.ready = false; this.waiting = []; this.buffer = ''; this.failed = 0; }
  start() {
    if (this.child || process.platform !== 'win32' || this.failed > 3) return;
    const file = path.join(__dirname, 'native', 'backdrop-sampler.ps1').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', "& ([ScriptBlock]::Create([System.IO.File]::ReadAllText('" + file.replace(/'/g, "''") + "')))"], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child; this.ready = false; this.buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      this.buffer += chunk;
      let end;
      while ((end = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, end).trim(); this.buffer = this.buffer.slice(end + 1);
        if (!this.ready) { if (line === 'ready') this.ready = true; continue; }
        const [mean, spread] = line.split(' ').map(Number);
        this.waiting.shift()?.(Number.isFinite(mean) && Number.isFinite(spread) ? { mean, spread } : null);
      }
    });
    const gone = () => { if (this.child !== child) return; this.child = null; this.ready = false; this.failed++; for (const done of this.waiting.splice(0)) done(null); };
    child.on('exit', gone); child.on('error', gone); child.stdin.on('error', () => {});
  }
  // Brillo del rectángulo (píxeles físicos) o null si el proceso aún no está listo.
  sample(rect) {
    this.start();
    if (!this.child || !this.ready || this.waiting.length) return Promise.resolve(null);
    return new Promise(resolve => {
      const timer = setTimeout(() => { const index = this.waiting.indexOf(done); if (index >= 0) this.waiting.splice(index, 1); resolve(null); }, 1500);
      const done = value => { clearTimeout(timer); resolve(value); };
      this.waiting.push(done);
      this.child.stdin.write([rect.x, rect.y, rect.width, rect.height].map(Math.round).join(' ') + '\n');
    });
  }
  get available() { return !!this.child; }
  stop() { const child = this.child; this.child = null; this.ready = false; for (const done of this.waiting.splice(0)) done(null); try { child?.stdin.end(); child?.kill(); } catch {} }
}

class FloatingWidget {
  constructor({ onCommand, getState, positionFile = null, adaptiveBackdrop = true }) {
    Object.assign(this, { onCommand, getState, positionFile, adaptiveBackdrop });
    this.backdrop = null; this.backdropTimer = null; this.sampling = false; this.pendingMode = null; this.sampler = new BackdropSampler();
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
    guard('widget-hint', on => this.setHint(!!on));
    // Pulso del arrastre desde la barra en cada cuadro de la pantalla (requestAnimationFrame):
    // mueve el círculo al ritmo del monitor. El temporizador de dragStart queda de respaldo.
    this.onDragTick = event => { if (this.alive && event.sender === this.window.webContents && this.dragging) this.dragStep?.(true); };
    ipcMain.on('widget-drag-tick', this.onDragTick);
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
    if (this.dragging || this.flying) return;
    const display = this.displayFor(this.bar);
    const { flip, docked, floating = false, orbX, ...bounds } = widgetBounds(display, this.expanded && !this.docked, this.bar || defaultBar(display), this.docked);
    this.flip = flip; this.floating = floating;
    // Todo en reposo va a la rejilla de píxeles del escalado (barra, menú y círculo flotante).
    const aligned = alignToPixels(bounds, display);
    this.window.setBounds(aligned);
    // Dónde queda el avatar dentro del menú abierto (el ajuste a píxeles puede correr la ventana).
    this.send('widget-data', { docked: this.docked, floating, orbX: orbX === undefined ? null : orbX + bounds.x - aligned.x });
  }
  // Arrastre: mientras se mantiene el clic la barra (o el menú fijado) se vuelve un círculo con
  // el avatar que sigue al cursor; la posición se lee en el proceso principal, así no se pierde
  // aunque el puntero salga de la ventana. Se envía la velocidad (para que el avatar se incline
  // y el círculo se estire) y si está en la zona superior (para avisar que se fijará el menú).
  dragStart() {
    if (!this.alive) return false;
    this.setHint(false);
    clearInterval(this.dragTimer);
    // Avatar flotante con el menú de burbujas abierto: se mueve todo junto y el menú sigue abierto.
    if (this.expanded && this.floating && !this.docked) return this.menuDragStart();
    this.expanded = false;
    this.dragging = true;
    if (this.docked) { this.docked = false; this.send('widget-data', { docked: false }); }
    const follow = () => {
      const cursor = screen.getCursorScreenPoint(), display = screen.getDisplayNearestPoint(cursor);
      return { cursor, display, orb: orbBounds(cursor, display) };
    };
    const first = follow();
    this.window.setBounds(first.orb);
    // Por si estaba pegada a un costado o volando: se despega al tomarla.
    clearInterval(this.flight); this.flight = null; this.flying = false;
    if (this.stuck) { this.stuck = null; this.send('widget-data', { stuck: null }); }
    const shake = shakeTracker(); let shout = 0;
    this.ensureShout();
    this.throwSamples = [{ t: performance.now(), x: first.cursor.x, y: first.cursor.y }];
    this.shake = shake;
    let last = first.orb, lastAt = performance.now(), velocity = { vx: 0, vy: 0 }, sent = { vx: 0, vy: 0, top: null }, lastSend = 0;
    let lastTick = 0;
    this.dragStep = (fromFrame = false) => {
      if (!this.alive || !this.dragging) return;
      const now = performance.now();
      // Pulso principal: un cuadro de la pantalla de la barra (requestAnimationFrame). El
      // temporizador solo actúa si los cuadros se detienen, así no se mueve dos veces por cuadro.
      if (fromFrame) lastTick = now; else if (now - lastTick < 40) return;
      const elapsed = Math.max(1, now - lastAt);
      const { cursor, display, orb } = follow();
      const moved = orb.x !== last.x || orb.y !== last.y;
      this.throwSamples.push({ t: now, x: cursor.x, y: cursor.y });
      if (this.throwSamples.length > 24) this.throwSamples.shift();
      // setBounds con tamaño fijo: con el escalado de Windows (125 %, 150 %) setPosition agranda
      // la ventana un píxel en cada paso y la barra se «alargaba sola» al moverla.
      if (moved) this.window.setBounds(orb);
      if (shout) this.moveShout(orb, display);
      // Velocidad suavizada en px por cuadro de 16 ms (no depende de cuántas veces se llame):
      // el avatar se inclina y el círculo se estira con ella.
      const decay = Math.pow(0.9, elapsed / 16), gain = 16 / elapsed * 0.5;
      velocity = { vx: (orb.x - last.x) * gain + velocity.vx * decay, vy: (orb.y - last.y) * gain + velocity.vy * decay };
      last = orb; lastAt = now;
      const vx = Math.round(velocity.vx), vy = Math.round(velocity.vy);
      const top = orbNearTop(cursor, display);
      const level = shake.step(velocity, now);
      if (level !== shout) {
        const was = shout; shout = level;
        if (shout && !was) this.showShout(orb, display); else if (!shout) this.hideShout();
        sent.top = null; // fuerza el envío con el nivel nuevo
      }
      if (top !== sent.top || (now - lastSend > 32 && (Math.abs(vx - sent.vx) > 1 || Math.abs(vy - sent.vy) > 1))) {
        sent = { vx, vy, top }; lastSend = now;
        this.send('widget-data', { drag: { vx, vy, nearTop: top, shake: shout } });
      }
    };
    this.dragTimer = setInterval(() => { if (!this.alive) return clearInterval(this.dragTimer); this.dragStep(false); }, 16);
    this.send('widget-data', { drag: { vx: 0, vy: 0, nearTop: orbNearTop(first.cursor, first.display) } });
    return true;
  }
  // Arrastre con el menú abierto: la ventana del menú sigue al cursor (el avatar queda bajo el
  // puntero) y las burbujas se reacomodan si se acerca a un borde. Mismo tamaño: sin parpadeos.
  menuDragStart() {
    this.dragging = true; this.menuDrag = true;
    let lastTick = 0, key = '';
    // Dónde se tomó el avatar: así no salta bajo el puntero al empezar.
    const startCursor = screen.getCursorScreenPoint(), startDisplay = this.displayFor(this.bar);
    const start = floatingMenuBounds(this.bar || defaultBar(startDisplay), startDisplay, Math.min(BAR_WIDTH, startDisplay.bounds.width));
    const edge = 21 + FLOAT_PAD - 1;
    const orbCenter = { x: start.x + start.orbX, y: start.flip ? start.y + edge : start.y + EXPANDED_HEIGHT - edge };
    const grab = { x: startCursor.x - orbCenter.x, y: startCursor.y - orbCenter.y };
    this.menuGrab = grab;
    this.dragStep = (fromFrame = false) => {
      if (!this.alive || !this.dragging) return;
      const now = performance.now();
      if (fromFrame) lastTick = now; else if (now - lastTick < 40) return;
      const cursor = screen.getCursorScreenPoint(), display = screen.getDisplayNearestPoint(cursor);
      const bar = { x: Math.round(cursor.x - grab.x - AVATAR_X), y: Math.round(cursor.y - grab.y - BAR_HEIGHT / 2) };
      const { flip, orbX, floating, ...bounds } = floatingMenuBounds(bar, display, Math.min(BAR_WIDTH, display.bounds.width));
      this.window.setBounds(bounds);
      this.bar = bar; this.flip = flip;
      const next = flip + ':' + Math.round(orbX);
      if (next !== key) { key = next; this.send('widget-data', { orbX, flip }); }
    };
    this.dragTimer = setInterval(() => { if (!this.alive) return clearInterval(this.dragTimer); this.dragStep(false); }, 16);
    return true;
  }
  // ---- Ayuda al pasar el mouse: «Herramientas · clic izquierdo» y «Más opciones · clic derecho» ----
  // Va en la misma ventana aparte del globo (transparente y sin clics): así no parpadea ni
  // cambia el tamaño de la barra.
  setHint(on) {
    const blocked = this.dragging || this.shouting || this.expanded || this.docked || this.flying || !this.visible;
    if (!on || blocked) {
      if (this.hinting) { this.hinting = false; if (!this.shouting && this.shoutWindow && !this.shoutWindow.isDestroyed()) this.shoutWindow.hide(); }
      return;
    }
    this.ensureShout();
    const anchor = this.window.getBounds(), display = screen.getDisplayMatching(anchor), area = display.bounds;
    const below = anchor.y - HINT_HEIGHT < area.y;
    const x = Math.round(Math.min(Math.max(anchor.x + anchor.width / 2 - HINT_WIDTH / 2, area.x), area.x + area.width - HINT_WIDTH));
    const rect = { x, y: below ? anchor.y + anchor.height - 2 : anchor.y - HINT_HEIGHT + 2, width: HINT_WIDTH, height: HINT_HEIGHT };
    this.hinting = true;
    void this.shoutReady.then(() => {
      const win = this.shoutWindow;
      if (!this.hinting || this.shouting || !win || win.isDestroyed()) return;
      win.setBounds(rect); win.webContents.send('shout-hint', { below });
      win.showInactive(); win.moveTop();
    });
  }
  // ---- Globo de texto al sacudirlo ----
  shoutRect(orb, display) {
    const { bounds } = display, below = orb.y - SHOUT_HEIGHT < bounds.y;
    const x = Math.round(Math.min(Math.max(orb.x + orb.width / 2 - SHOUT_WIDTH / 2, bounds.x), bounds.x + bounds.width - SHOUT_WIDTH));
    return { below, rect: { x, y: below ? orb.y + orb.height - 4 : orb.y - SHOUT_HEIGHT + 4, width: SHOUT_WIDTH, height: SHOUT_HEIGHT } };
  }
  // La ventana del globo se crea por adelantado (oculta): tarda en cargar y debe estar lista al sacudir.
  ensureShout() {
    if (!this.shoutWindow || this.shoutWindow.isDestroyed()) {
      const win = new BrowserWindow({
        width: SHOUT_WIDTH, height: SHOUT_HEIGHT, show: false, title: 'LumaCast · Globo',
        frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, skipTaskbar: true, focusable: false,
        resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true,
        webPreferences: { preload: path.join(__dirname, 'shout-preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true }
      });
      win.setAlwaysOnTop(true, 'screen-saver'); win.setContentProtection(true); win.setIgnoreMouseEvents(true);
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', event => event.preventDefault());
      this.shoutReady = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
      void win.loadFile(path.join(__dirname, 'shout.html'));
      this.shoutWindow = win;
    }
  }
  showShout(orb, display) {
    this.ensureShout(); this.hinting = false;
    let index = 0;
    const say = () => {
      const win = this.shoutWindow; if (!win || win.isDestroyed()) return;
      win.webContents.send('shout-text', { text: SHOUT_TEXTS[index++ % SHOUT_TEXTS.length], below: this.shoutBelow });
    };
    this.moveShout(orb, display);
    void this.shoutReady.then(() => {
      if (!this.shouting) return;
      say(); this.shoutWindow.showInactive(); this.shoutWindow.moveTop();
      clearInterval(this.shoutTimer); this.shoutTimer = setInterval(say, 1100);
    });
    this.shouting = true;
  }
  moveShout(orb, display) {
    const win = this.shoutWindow; if (!win || win.isDestroyed()) return;
    const { below, rect } = this.shoutRect(orb, display);
    if (below !== this.shoutBelow) { this.shoutBelow = below; win.webContents.send('shout-text', { text: '', below }); }
    win.setBounds(rect);
  }
  hideShout() {
    this.shouting = false; clearInterval(this.shoutTimer); this.shoutTimer = null;
    if (this.shoutWindow && !this.shoutWindow.isDestroyed()) this.shoutWindow.hide();
  }
  dragEnd() {
    clearInterval(this.dragTimer); this.dragTimer = null;
    const wasDragging = this.dragging; this.dragging = false;
    this.hideShout();
    if (!this.alive) return null;
    if (this.menuDrag) {
      this.menuDrag = false;
      const cursor = screen.getCursorScreenPoint(), grab = this.menuGrab || { x: 0, y: 0 };
      const point = { x: cursor.x - grab.x, y: cursor.y - grab.y };
      const display = screen.getDisplayNearestPoint(point), drop = dropAt(point, display);
      this.bar = drop.bar; this.docked = drop.docked;
      if (drop.docked) this.expanded = false;
      this.place(); this.savePosition();
      this.forceNextBackdrop = true; this.startBackdrop();
      return { ...this.bar, docked: this.docked, menu: true, expanded: this.expanded, flip: this.flip };
    }
    let dizzy = false;
    if (wasDragging) {
      // Se usa el cursor (no el centro del círculo) para poder dejarla pegada al borde inferior.
      const point = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(point), drop = dropAt(point, display);
      const now = performance.now();
      dizzy = !!this.shake?.dizzy(now);
      const thrown = !drop.docked && !onTaskbar(drop.bar, display) && throwSide(this.throwSamples || [], now, display);
      this.throwSamples = null; this.shake = null;
      if (thrown) { this.throwTo(thrown, point, display, dizzy); return { ...drop.bar, docked: false, thrown: thrown.side, dizzy }; }
      // Posición final sobre la rejilla de píxeles (ver alignToPixels): lo guardado es lo que se ve.
      const rect = drop.docked
        ? alignToPixels({ x: drop.bar.x, y: display.bounds.y + DOCK_TOP, width: dockWidth(display), height: DOCK_HEIGHT }, display)
        : onTaskbar(drop.bar, display) ? alignToPixels({ ...drop.bar, width: Math.min(BAR_WIDTH, display.bounds.width), height: BAR_HEIGHT }, display) : { ...drop.bar };
      this.bar = { x: rect.x, y: drop.docked ? drop.bar.y : rect.y }; this.docked = drop.docked;
    }
    this.place(); this.savePosition();
    // Lugar nuevo: se lee el fondo enseguida y se aplica sin esperar la confirmación.
    this.forceNextBackdrop = true; this.startBackdrop();
    return { ...this.bar, docked: this.docked, dizzy };
  }
  // Vuelo hasta el borde y «chicle» pegado a la pared. Sigue la dirección del lanzamiento y se
  // frena un poco; al llegar, el renderer aplasta el círculo contra el borde (stuck).
  throwTo({ side, vx, vy }, point, display, dizzy) {
    const { bounds } = display, half = ORB_SIZE / 2;
    const start = { x: point.x, y: point.y };
    const endX = side === 'right' ? bounds.x + bounds.width - half : bounds.x + half;
    const distance = Math.abs(endX - start.x);
    const duration = Math.max(110, Math.min(420, distance / Math.abs(vx)));
    const endY = Math.min(Math.max(start.y + vy * duration * 0.6, bounds.y + half), bounds.y + bounds.height - half);
    this.flying = true; this.expanded = false;
    this.send('widget-data', { flying: side });
    const began = performance.now();
    clearInterval(this.flight);
    this.flight = setInterval(() => {
      if (!this.alive) { clearInterval(this.flight); this.flight = null; return; }
      const t = Math.min(1, (performance.now() - began) / duration);
      const ease = 1 - Math.pow(1 - t, 1.6);
      this.window.setBounds(orbBounds({ x: start.x + (endX - start.x) * ease, y: start.y + (endY - start.y) * ease }, display));
      if (t < 1) return;
      clearInterval(this.flight); this.flight = null; this.flying = false;
      this.bar = { x: Math.round(endX - AVATAR_X), y: Math.round(endY - BAR_HEIGHT / 2) }; this.docked = false;
      this.stuck = side;
      this.place(); this.savePosition();
      this.send('widget-data', { stuck: side, dizzy });
      this.forceNextBackdrop = true; this.startBackdrop();
    }, 16);
  }
  // Fondo adaptativo en tiempo real: cada ~1 s (más seguido al arrastrar) se mira la pantalla
  // detrás de la barra. La barra está excluida de las capturas (setContentProtection), así que
  // la miniatura muestra el fondo real. Un cambio se aplica tras confirmarse en dos lecturas.
  startBackdrop() {
    clearTimeout(this.backdropTimer);
    if (!this.adaptiveBackdrop || !this.visible) return;
    const next = () => { this.backdropTimer = setTimeout(() => this.startBackdrop(), this.dragging ? 300 : 1000); };
    this.sampleBackdrop().catch(() => {}).finally(next);
  }
  // Mirada del avatar: ~20 veces por segundo se envía dónde está el cursor respecto de la
  // ventana (solo si cambió) para que los ojos lo sigan. Mientras se arrastra no hace falta.
  startLook() {
    clearInterval(this.lookTimer);
    let last = '';
    this.lookTimer = setInterval(() => {
      if (!this.visible || this.dragging) return;
      const cursor = screen.getCursorScreenPoint(), bounds = this.window.getBounds();
      const key = (cursor.x - bounds.x) + ',' + (cursor.y - bounds.y);
      if (key === last) return;
      last = key;
      this.send('widget-data', { look: { x: cursor.x - bounds.x, y: cursor.y - bounds.y } });
    }, 50);
  }
  stopLook() { clearInterval(this.lookTimer); this.lookTimer = null; }
  stopBackdrop() { clearTimeout(this.backdropTimer); this.backdropTimer = null; this.sampler.stop(); }
  async sampleBackdrop() {
    if (this.sampling || !this.visible) return;
    this.sampling = true;
    try {
      const bounds = this.window.getBounds();
      const display = screen.getDisplayMatching(bounds), scale = 0.25;
      // Lectura rápida en el proceso aparte (solo el rectángulo de la barra, en píxeles físicos).
      if (process.platform === 'win32' && this.sampler.failed <= 3) {
        const pad = 4, area = { x: bounds.x - pad, y: bounds.y - pad, width: bounds.width + pad * 2, height: bounds.height + pad * 2 };
        const physical = typeof screen.dipToScreenRect === 'function' ? screen.dipToScreenRect(this.window, area) : area;
        const stats = await this.sampler.sample(physical);
        if (stats) { this.applyBackdrop(stats); return; }
        if (this.sampler.available || this.dragging) return; // aún arrancando: se espera la próxima vuelta
      }
      // Respaldo (sin el proceso aparte): captura de Electron, nunca durante el arrastre porque lo frena.
      if (this.dragging) return;
      const size = { width: Math.max(1, Math.round(display.bounds.width * scale)), height: Math.max(1, Math.round(display.bounds.height * scale)) };
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
      const source = sources.find(item => item.display_id === String(display.id)) || (sources.length === 1 ? sources[0] : null);
      if (!source || source.thumbnail.isEmpty() || !this.visible) return;
      const image = source.thumbnail, real = image.getSize();
      const fx = real.width / display.bounds.width, fy = real.height / display.bounds.height;
      // Zona de la barra (sin el círculo transparente de alrededor al arrastrar), con un pequeño margen.
      const pad = 4;
      const left = Math.max(0, Math.floor((bounds.x - display.bounds.x - pad) * fx)), top = Math.max(0, Math.floor((bounds.y - display.bounds.y - pad) * fy));
      const right = Math.min(real.width, Math.ceil((bounds.x - display.bounds.x + bounds.width + pad) * fx)), bottom = Math.min(real.height, Math.ceil((bounds.y - display.bounds.y + bounds.height + pad) * fy));
      if (right <= left || bottom <= top) return;
      this.applyBackdrop(backdropStats(image.crop({ x: left, y: top, width: right - left, height: bottom - top }).toBitmap()));
    } finally { this.sampling = false; }
  }
  applyBackdrop(stats) {
    {
      if (!this.visible) return;
      const mode = backdropMode(stats, this.backdrop);
      if (mode === this.backdrop) { this.pendingMode = null; return; }
      // Primera lectura (o tras soltar la barra en otro lugar): se aplica de inmediato.
      if (!this.backdrop || this.pendingMode === mode || this.forceNextBackdrop) {
        this.forceNextBackdrop = false; this.pendingMode = null; this.setBackdrop(mode, stats);
      } else this.pendingMode = mode;
    }
  }
  // Solo pruebas: fija el modo y detiene la lectura automática.
  forceBackdrop(mode) { this.adaptiveBackdrop = false; this.stopBackdrop(); this.setBackdrop(mode); }
  setBackdrop(mode, stats = null) {
    this.backdrop = mode;
    this.send('widget-data', { backdrop: mode, luminance: stats ? Math.round(stats.mean * 100) / 100 : null });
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
    // Globo de las sacudidas, listo de antemano (oculto).
    setTimeout(() => { if (this.window === window && !window.isDestroyed()) this.ensureShout(); }, 4000);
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
      this.forceNextBackdrop = true; this.startBackdrop(); this.startLook();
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
    this.shouldShow = false; clearTimeout(this.revealCheck); this.stopBackdrop(); this.stopLook();
    clearInterval(this.keepTop); clearInterval(this.dragTimer); this.dragTimer = null; this.dragging = false;
    if (!this.alive) return;
    this.expanded = false; this.window.hide(); this.place();
  }
  setExpanded(value) {
    if (!this.alive) return { expanded: false, flip: false };
    if (value) this.setHint(false);
    if (this.docked) return { expanded: false, flip: false, docked: true };
    this.expanded = !!value;
    // Al abrir el menú se despega de la pared.
    if (this.expanded && this.stuck) { this.stuck = null; this.send('widget-data', { stuck: null }); }
    this.place();
    if (this.expanded) this.window.focus();
    return { expanded: this.expanded, flip: this.flip };
  }
  send(channel, payload) { if (this.alive) this.window.webContents.send(channel, payload); }
  update(part) { Object.assign(this.data, part); this.send('widget-data', part); }
  // Estado completo (también al cargar la vista): incluye si es el círculo flotante, para que no se
  // vea la barra completa apretada dentro del círculo.
  pushState() { this.send('widget-data', { ...this.getState(), ...this.data, docked: this.docked, floating: !!this.floating && !this.docked, ...(this.backdrop ? { backdrop: this.backdrop } : {}) }); }
  dispose() {
    this.shouldShow = false; clearTimeout(this.revealCheck); this.stopBackdrop(); this.stopLook();
    clearInterval(this.keepTop); clearInterval(this.dragTimer); clearInterval(this.flight); this.hideShout(); if (this.shoutWindow && !this.shoutWindow.isDestroyed()) this.shoutWindow.destroy();
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(event, this.reposition);
    for (const name of ['widget-state', 'widget-expand', 'widget-collapse', 'widget-command', 'widget-drag-start', 'widget-drag-end']) ipcMain.removeHandler(name);
    ipcMain.removeListener('widget-drag-tick', this.onDragTick);
    if (this.alive) this.window.destroy();
  }
}

module.exports = { shakeTracker, throwSide, SHOUT_PAD, FLOAT_PAD, FloatingWidget, BackdropSampler, onTaskbar, pixelStep, alignToPixels, DOCK_TOP, backdropStats, backdropMode, widgetBounds, orbBounds, orbNearTop, dropAt, ORB_SIZE, DOCK_ZONE, AVATAR_X, defaultBar, clampBar, nearTop, dockWidth, BAR_WIDTH, BAR_HEIGHT, EXPANDED_HEIGHT, DOCK_WIDTH, DOCK_COMPACT_WIDTH, DOCK_HEIGHT, DOCK_EDGE };
