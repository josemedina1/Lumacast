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
const { coversDisplay } = require('./helper-host');
const Bubbles = require('./bubbles');

// Barra compacta: avatar a la izquierda y, a su lado, el clima unos segundos y luego la conexión
// (icono Wi-Fi o cable en verde, amarillo o rojo con los ms debajo).
// AVATAR_X: centro del avatar dentro de la barra (para dejarla donde estaba el círculo).
// MENU_WIDTH × EXPANDED_HEIGHT: ventana cuadrada del menú de burbujas abierto (= MENU_SIZE).
const BAR_WIDTH = 196, BAR_HEIGHT = 40, EXPANDED_HEIGHT = 320, AVATAR_X = 22, MENU_WIDTH = 320;
// Mini chat con la IA (burbuja de Gemini del menú de clic izquierdo): bajo el avatar si cabe o
// sobre las burbujas si abajo no cabe.
const CHAT_WIDTH = 300, CHAT_SMALL = 60, CHAT_FULL = 360;
// Sin usar la burbuja (clic, arrastre o mouse encima) por este tiempo, vuelve sola a la esquina.
const WIDGET_IDLE = 10 * 60 * 1000;
const chatEntry = pathToFileURL(path.join(__dirname, 'widget-chat.html')).href;
// Avatar flotante con el menú abierto: margen bajo (o sobre) el avatar para que su resplandor y su
// sombra no queden cortados por el borde de la ventana. Múltiplo de 4 (rejilla de píxeles a 125 %).
const FLOAT_PAD = 12;
// Menú de burbujas: ventana cuadrada alrededor del avatar. Las burbujas forman un solo anillo en
// orden (empieza por Inicio) y, junto a un costado o una esquina, un arco seguido hacia el lado libre.
const MENU_SIZE = 320;
const MENU_SETS = { tools: Bubbles.DEFAULT, settings: Bubbles.SETTINGS };
// Lejos de los bordes, con muchas burbujas elegidas el anillo crece hasta que caben todas.
const MENU_SIZES = [MENU_SIZE, 380, 456];
const RING_RADII = [84, 92, 100, 110, 120, 132, 146, 160, 176, 194, 214];
// Atribución de OpenWeather (tamaño aproximado): va en un rincón libre de la ventana.
const CREDIT = { width: 180, height: 20 };
// Menú horizontal fijado arriba: ancho completo con etiquetas o compacto (solo iconos) en
// pantallas angostas. DOCK_EDGE: distancia al borde superior que activa el modo fijado.
const DOCK_WIDTH = 840, DOCK_COMPACT_WIDTH = 500, DOCK_HEIGHT = 48, DOCK_EDGE = 30, DOCK_TOP = 4;
// Círculo de arrastre (ventana cuadrada con el avatar al centro). DOCK_ZONE: si el centro del
// círculo queda a esta distancia del borde superior, al soltarlo se fija el menú arriba.
const ORB_SIZE = 60, DOCK_ZONE = 56;
// Sin borde iluminado si el avatar queda a menos de esto (DIP) de un borde de la pantalla.
const EDGE_GAP = 24;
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
  // (la barra es angosta: el menú abierto usa su propia ventana de MENU_WIDTH alrededor del avatar)
  return {
    x: Math.round(Math.min(Math.max(bar.x, bounds.x), bounds.x + bounds.width - width)),
    y: Math.round(Math.min(Math.max(bar.y, bounds.y), bounds.y + bounds.height - BAR_HEIGHT))
  };
}
// Ventana para la barra en `bar`. Expandida crece hacia arriba; si no cabe (barra cerca del
// borde superior), crece hacia abajo y las burbujas se despliegan bajo la barra (flip).
// Burbujas ocultas en este equipo (Funciones visibles): no ocupan lugar en el anillo ni en el menú fijado.
let hiddenTools = [], chosenTools = [...Bubbles.DEFAULT];
function visibleTools(set) { const ids = (set === 'settings' ? MENU_SETS.settings : chosenTools).filter(id => !hiddenTools.includes(id)); return ids.length ? ids : [set === 'settings' ? 'tool-menu' : 'tool-home']; }
function dockWidth(display) {
  if (display.bounds.width < DOCK_WIDTH + 160) return Math.min(DOCK_COMPACT_WIDTH, display.bounds.width);
  return Math.max(DOCK_COMPACT_WIDTH, DOCK_WIDTH - 64 * hiddenTools.filter(id => MENU_SETS.tools.includes(id) || (MENU_SETS.settings.includes(id) && id !== 'tool-edit')).length);
}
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
// reclama («¡Suéltame!») al segundo de sacudirlo; nivel 2 = 2 s seguidos: al soltarlo queda mareado.
// Reacciona en 1 a 2 s (detectar la sacudida + SHAKE_TALK) y cada mensaje queda SHOUT_READ a la vista.
const SHAKE_SPEED = 8, SHAKE_WINDOW = 700, SHAKE_GRACE = 500, SHAKE_TALK = 1000, SHAKE_DIZZY = 2000, SHOUT_READ = 2000;
// Globo de texto: ventana aparte, transparente y sin clics, que acompaña al avatar (así el círculo
// nunca cambia de tamaño mientras se arrastra: sin parpadeos ni saltos).
// Frases al azar mientras lo sacuden (sin repetir la anterior); con la sacudida fuerte, frases de mareo.
const SHOUT_WIDTH = 190, SHOUT_HEIGHT = 46;
const SHOUT_TEXTS = ['¡Suéltame!', '¡No me sacudas!', '¡Ayudaaa!', '¡Bájame!', '¡Oye, tranquilo!', '¡Que me caigo!', '¡Alto ahí!', '¡Socorro!', '¡Así no!', '¡Me despeinas!', '¡Con cuidado!', '¡Ey, ey, ey!', '¡Pido tregua!', '¡No soy maraca!', '¡Llamen a TI!', '¡Bájale!'];
const SHOUT_DIZZY_TEXTS = ['¡Me mareo!', '¡Todo da vueltas!', '¡Veo estrellas!', '¡Ay, mi cabeza!', '¡Voy a vomitar!', '¡Para, por favor!', '¿Dónde estoy?', '¡Qué mareo!'];
function shoutPick(list, previous, random = Math.random) {
  const options = list.filter(text => text !== previous);
  return options[Math.floor(random() * options.length)] || list[0];
}
// Ayuda al pasar el mouse (dos etiquetas blancas).
const HINT_WIDTH = 210, HINT_HEIGHT = 74;
const SHOUT_PAD = 0;
// Aviso hablado del avatar (por ejemplo, actualizaciones pendientes): queda NOTICE_READ a la vista.
const NOTICE_WIDTH = 270, NOTICE_HEIGHT = 50, NOTICE_READ = 12000;
const shoutEntry = pathToFileURL(path.join(__dirname, 'shout.html')).href;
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
    // Mareado al soltar: la sacudida llegó a SHAKE_DIZZY y siguió hasta hace poco (2,5 s).
    dizzy(now) { return peak >= 2 && now - lastFlip <= 2500; }
  };
}
// Lanzamiento: un golpe brusco del mouse hacia un costado al soltar. El avatar vuela hasta ese borde
// y queda pegado como un chicle. Para no confundirlo con moverla de lugar:
// - al soltar va muy rápido (THROW_SPEED px/ms en los últimos THROW_RECENT ms), casi en horizontal;
// - no venía frenando (quien la acomoda en un lugar frena antes de soltar);
// - recorrió al menos THROW_DISTANCE px en los últimos THROW_BEFORE ms.
const THROW_SPEED = 2.2, THROW_RECENT = 60, THROW_BEFORE = 180, THROW_DISTANCE = 180;
function throwSide(samples, now, display) {
  // Mientras se arrastra se lee en cada cuadro aunque el cursor no se mueva: si se detuvo, la
  // velocidad es 0.
  const end = samples[samples.length - 1];
  if (!end || now - end.t > 120 || samples.length < 3) return null;
  const at = ms => { let pick = samples[0]; for (const sample of samples) if (sample.t <= end.t - ms) pick = sample; return pick; };
  const a = at(THROW_RECENT), b = at(THROW_BEFORE);
  const dtA = Math.max(16, end.t - a.t), dtB = Math.max(16, a.t - b.t);
  const vx = (end.x - a.x) / dtA, vy = (end.y - a.y) / dtA;
  if (Math.abs(vx) < THROW_SPEED || Math.abs(vx) < Math.abs(vy) * 1.2) return null;
  if (Math.hypot(vx, vy) < Math.hypot(a.x - b.x, a.y - b.y) / dtB * 0.85) return null; // venía frenando
  if (Math.abs(end.x - b.x) < THROW_DISTANCE) return null;
  const { bounds } = display;
  if (end.x <= bounds.x || end.x >= bounds.x + bounds.width) return null;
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
// Anillo de burbujas alrededor del avatar (orb: centro del avatar dentro de la ventana size).
// Todas en un solo anillo, separadas por igual y en orden (la primera es Inicio):
// - si caben alrededor, rodean el avatar empezando arriba y siguiendo como el reloj;
// - junto a un costado o una esquina, forman un arco seguido hacia el lado libre, empezando por el
//   extremo más cercano a arriba.
// Se usa el radio más chico en que las burbujas no se tocan (62 px entre centros, con margen).
// - si en el arco no caben todas, se ven las primeras y el resto gira con la rueda (spin: arco y lugares).
const deg = Math.PI / 180;
const angleGap = (a, b) => { const d = Math.abs((((a - b) % 360) + 360) % 360); return Math.min(d, 360 - d); };
function ringLayout(ids, orb, size) {
  const n = ids.length, side = 32, top = 46; // arriba queda lugar para la etiqueta de la burbuja
  const at = (r, a) => ({ x: orb.x + r * Math.cos(a * deg), y: orb.y - r * Math.sin(a * deg) });
  const ok = (r, a) => { const p = at(r, a); return p.x >= side && p.x <= size.width - side && p.y >= top && p.y <= size.height - side; };
  const build = (r, start, step) => ids.map((id, i) => { const a = start + step * i, p = at(r, a); return { id, x: Math.round(p.x), y: Math.round(p.y), a: Math.round(((a % 360) + 360) % 360) }; });
  let fallback = null, most = 0;
  for (const r of RING_RADII) {
    const min = 2 * Math.asin(Math.min(1, 32 / r)) / deg;
    const valid = Array.from({ length: 360 }, (_, a) => ok(r, a));
    if (valid.every(Boolean)) {
      if (360 / n >= min) return { radius: r, full: true, points: build(r, 90, -360 / n) };
      continue;
    }
    // Tramo libre más largo (puede pasar por 0°).
    const blocked = valid.indexOf(false);
    let best = null, run = 0, from = 0;
    for (let k = 1; k <= 360; k++) {
      const a = blocked + k;
      if (valid[a % 360]) { if (!run) from = a; run++; if (!best || run > best.length) best = { from, length: run }; } else run = 0;
    }
    if (!best) continue;
    const span = best.length - 1;
    const step = n > 1 ? Math.min(span / (n - 1), 360 / n) : 0, used = step * (n - 1);
    const low = best.from + (span - used) / 2, high = low + used;
    const fits = n < 2 || span >= min * (n - 1);
    // Empieza en el extremo más cercano a arriba (90°) y sigue hacia el otro.
    const layout = angleGap(high, 90) <= angleGap(low, 90) ? build(r, high, -step) : build(r, low, step);
    if (fits) return { radius: r, points: layout };
    const slots = Math.min(n - 1, Math.floor(span / min) + 1);
    // Más lejos del avatar solo si cerca caben muy pocas.
    if (slots <= most || (r > 180 && most >= 4)) continue;
    most = slots; const gap = slots > 1 ? Math.min(span / (slots - 1), min * 1.35) : 0, bottom = best.from + (span - gap * (slots - 1)) / 2, upper = bottom + gap * (slots - 1);
    const [start, turn] = angleGap(upper, 90) <= angleGap(bottom, 90) ? [upper, -gap] : [bottom, gap];
    fallback = { radius: r, points: build(r, start, turn).slice(0, slots), spin: { radius: r, start, step: turn, slots } };
  }
  return fallback || { radius: RING_RADII[0], points: build(RING_RADII[0], 90, -360 / Math.max(1, n)) };
}
// Rincón libre para la atribución de OpenWeather (sin tapar burbujas, sus etiquetas ni el avatar).
function creditSpot(points, orb, size) {
  const { width: w, height: h } = CREDIT, m = 6;
  const spots = [[(size.width - w) / 2, m], [(size.width - w) / 2, size.height - h - m], [m, m], [size.width - w - m, m], [m, size.height - h - m], [size.width - w - m, size.height - h - m]];
  const items = [...points.map(p => ({ x: p.x, y: p.y, r: 32, label: 22 })), { x: orb.x, y: orb.y, r: 28, label: 0 }];
  const free = ([x, y]) => !items.some(c => c.x + c.r > x && c.x - c.r < x + w && c.y + c.r > y && c.y - c.r - c.label < y + h);
  const spot = spots.find(free) || spots[0];
  return { x: Math.round(spot[0]), y: Math.round(spot[1]) };
}
// Menú de burbujas del avatar flotante: el avatar no se mueve de donde está. La ventana (cuadrada)
// se centra en él dentro de la pantalla; orbX/orbY dicen dónde queda el avatar en ella.
function floatingMenuBounds(bar, display, set = 'tools') {
  const first = menuBounds(bar, display, set, MENU_SIZES[0]); if (!first.spin) return first;
  for (const size of MENU_SIZES.slice(1)) { const next = menuBounds(bar, display, set, size); if (next.full) return next; }
  return first;
}
function menuBounds(bar, display, set, size) {
  const orb = orbBounds({ x: bar.x + AVATAR_X, y: bar.y + BAR_HEIGHT / 2 }, display), { bounds } = display;
  const cx = orb.x + ORB_SIZE / 2, cy = orb.y + ORB_SIZE / 2;
  const width = Math.min(size, bounds.width), height = Math.min(size, bounds.height);
  const x = Math.round(Math.min(Math.max(cx - width / 2, bounds.x), bounds.x + bounds.width - width));
  const y = Math.round(Math.min(Math.max(cy - height / 2, bounds.y), bounds.y + bounds.height - height));
  const center = { x: cx - x, y: cy - y };
  const ring = ringLayout(visibleTools(set), center, { width, height });
  return { x, y, width, height, flip: false, floating: true, orbX: center.x, orbY: center.y, ring: ring.points, radius: ring.radius, full: !!ring.full, spin: ring.spin || null, credit: creditSpot(ring.points, center, { width, height }) };
}
function widgetBounds(display, expanded = false, bar = defaultBar(display), docked = false, set = 'tools') {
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
  // Menú abierto (en la barra de tareas o flotando): el avatar queda en su lugar y las burbujas se
  // abren a su alrededor, hacia el lado libre.
  return floatingMenuBounds(floating ? bar : { x, y }, display, set);
}
// Dónde va el mini chat: al lado del anillo de burbujas (a la derecha si cabe, si no a la izquierda),
// a la altura del avatar; sin lugar a los lados, bajo o sobre el anillo.
// avatar: centro del avatar en la pantalla; box: rectángulo que ocupan el avatar y las burbujas.
function chatBounds(avatar, box, display, height) {
  const { workArea } = display, gap = 10, w = CHAT_WIDTH, m = 4;
  const clamp = (v, lo, hi) => Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi)));
  const y = clamp(avatar.y - height / 2, workArea.y + m, workArea.y + workArea.height - height - m);
  const right = box.x + box.width + gap, left = box.x - gap - w;
  if (right + w <= workArea.x + workArea.width - m) return { x: Math.round(right), y, width: w, height, side: 'right' };
  if (left >= workArea.x + m) return { x: Math.round(left), y, width: w, height, side: 'left' };
  const x = clamp(avatar.x - w / 2, workArea.x + m, workArea.x + workArea.width - w - m);
  const below = box.y + box.height + gap;
  if (below + height <= workArea.y + workArea.height - m) return { x, y: Math.round(below), width: w, height, side: 'below' };
  return { x, y: Math.round(Math.max(workArea.y + m, box.y - gap - height)), width: w, height, side: 'above' };
}
// Rectángulo (en la pantalla) que ocupan el avatar y las burbujas del menú abierto.
function ringBox(bounds, orb, ring) {
  const items = [{ x: orb.x, y: orb.y, r: 24 }, ...(ring || []).map(p => ({ x: p.x, y: p.y, r: 30 }))];
  const x0 = Math.min(...items.map(c => c.x - c.r)), x1 = Math.max(...items.map(c => c.x + c.r));
  const y0 = Math.min(...items.map(c => c.y - c.r)), y1 = Math.max(...items.map(c => c.y + c.r));
  return { x: bounds.x + x0, y: bounds.y + y0, width: x1 - x0, height: y1 - y0 };
}

// Proceso aparte que lee el brillo del fondo detrás de la barra (src/native/widget-helper.ps1,
// compartido con el monitor de red).
// Capturar la pantalla desde Electron detenía el proceso principal cerca de un segundo y el
// arrastre se trababa; así solo se copia el rectángulo de la barra y fuera del proceso principal.
const RELEASE_AFTER = 3 * 60 * 1000;
class BackdropSampler {
  constructor(host = require('./helper-host').shared) { this.host = host; }
  start() { this.host.useBackdrop(); }
  // Brillo del rectángulo (píxeles físicos) o null si el proceso aún no está listo.
  sample(rect) { return this.host.sample(rect); }
  get available() { return this.host.available; }
  get failed() { return this.host.failed; }
  stop() { this.host.releaseBackdrop(); }
}

class FloatingWidget {
  constructor({ onCommand, getState, positionFile = null, bubblesFile = null, adaptiveBackdrop = true, chat = null, idleMs = WIDGET_IDLE }) {
    Object.assign(this, { onCommand, getState, positionFile, bubblesFile, adaptiveBackdrop, chat, idleMs });
    let picked = null; try { picked = JSON.parse(fs.readFileSync(bubblesFile, 'utf8')).tools; } catch { /* aún no las cambia */ }
    chosenTools = Bubbles.clean(picked);
    this.lastActivity = Date.now(); this.chatWindow = null; this.chatHeight = CHAT_SMALL; this.chatOpen = false;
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
    guard('widget-state', () => ({ ...this.getState(), ...this.data, tools: chosenTools, expanded: this.expanded, docked: this.docked }));
    guard('widget-expand', set => this.setExpanded(true, set === 'tools' ? 'tools' : 'settings'));
    guard('widget-activity', () => { this.touch(); });
    guard('widget-collapse', () => this.setExpanded(false));
    // Burbuja de Gemini: abre o cierra la mini ventana de chat (el menú queda abierto).
    guard('widget-chat', () => this.toggleChat());
    guard('widget-command', command => this.onCommand(String(command)));
    guard('widget-drag-start', () => this.dragStart());
    guard('widget-drag-end', () => this.dragEnd());
    guard('widget-hint', on => this.setHint(!!on));
    // Clic en el aviso del avatar (solo mientras está a la vista): abre lo que anuncia.
    ipcMain.handle('shout-click', event => {
      const win = this.shoutWindow;
      if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame?.url !== shoutEntry) throw new Error('Origen no autorizado.');
      const action = this.noticing; if (!action) return;
      this.touch(); this.hideNotice(); action();
    });
    // Pulso del arrastre desde la barra en cada cuadro de la pantalla (requestAnimationFrame):
    // mueve el círculo al ritmo del monitor. El temporizador de dragStart queda de respaldo.
    // Mini chat: solo la ventana del chat puede usar estos canales.
    const chatGuard = (name, handler) => ipcMain.handle(name, (event, ...args) => {
      const win = this.chatWindow;
      if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame?.url !== chatEntry) throw new Error('Origen no autorizado.');
      this.touch();
      return handler(...args);
    });
    chatGuard('wchat-grow', full => { this.chatHeight = full ? CHAT_FULL : CHAT_SMALL; this.placeChat(); return true; });
    chatGuard('wchat-close', () => { this.send('widget-close'); return true; });
    chatGuard('wchat-hide', () => { this.hideChat(); if (this.expanded) this.window.focus(); return true; });
    chatGuard('wchat-send', input => this.chat?.send(input));
    chatGuard('wchat-list', () => this.chat?.list() || []);
    chatGuard('wchat-get', id => this.chat?.get(id) || null);
    chatGuard('wchat-repair', ids => this.chat?.repair(ids));
    chatGuard('wchat-task', id => { this.touch(); return this.chat?.task(id); });
    chatGuard('wchat-service', () => this.chat?.service());
    chatGuard('wchat-open', page => { this.send('widget-close'); return this.chat?.open(page); });
    // Vuelve sola a la esquina si nadie la usa (revisión cada 30 s).
    this.idleTimer = setInterval(() => { if (this.visible && Date.now() - this.lastActivity >= this.idleMs) { this.lastActivity = Date.now(); this.goHome(); } }, Math.min(30000, Math.max(250, this.idleMs / 4)));
    this.idleTimer.unref?.();
    this.onDragTick = event => { if (this.alive && event.sender === this.window.webContents && this.dragging) this.dragStep?.(true); };
    ipcMain.on('widget-drag-tick', this.onDragTick);
  }
  get alive() { return !!this.window && !this.window.isDestroyed(); }
  // Clic, arrastre, mouse encima o uso del mini chat: la burbuja está en uso.
  touch() { this.lastActivity = Date.now(); }
  // ¿Ya está en su lugar de inicio (esquina inferior izquierda, sobre la barra de tareas)?
  atHome() {
    const display = this.displayFor(this.bar), home = defaultBar(display);
    return !this.docked && (!this.bar || (Math.abs(this.bar.x - home.x) <= 2 && Math.abs(this.bar.y - home.y) <= 2));
  }
  // Vuelve sola a la esquina inferior izquierda: cierra el menú y el chat y vuela hasta allá.
  goHome() {
    if (!this.visible || this.dragging || this.flying || this.homing) return false;
    if (this.atHome()) { if (this.expanded) this.send('widget-close'); return false; }
    this.setHint(false); this.hideNotice(); this.hideChat();
    const display = this.displayFor(this.bar), home = defaultBar(display);
    const now = this.window.getBounds();
    const start = this.docked ? { x: now.x + 24, y: now.y + now.height / 2 } : this.floating && !this.expanded ? { x: now.x + now.width / 2, y: now.y + now.height / 2 } : { x: (this.bar?.x ?? home.x) + AVATAR_X, y: (this.bar?.y ?? home.y) + BAR_HEIGHT / 2 };
    const end = { x: home.x + AVATAR_X, y: home.y + BAR_HEIGHT / 2 };
    this.expanded = false; this.docked = false; this.stuck = null; this.homing = true;
    this.send('widget-data', { homing: true, docked: false, floating: true, stuck: null });
    const began = performance.now(), duration = 900;
    clearInterval(this.flight);
    this.flight = setInterval(() => {
      if (!this.alive) { clearInterval(this.flight); this.flight = null; this.homing = false; return; }
      const t = Math.min(1, (performance.now() - began) / duration);
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      this.window.setBounds(orbBounds({ x: start.x + (end.x - start.x) * ease, y: start.y + (end.y - start.y) * ease }, display));
      if (t < 1) return;
      clearInterval(this.flight); this.flight = null; this.homing = false;
      this.bar = null;
      try { if (this.positionFile) fs.rmSync(this.positionFile, { force: true }); } catch {}
      this.place();
      this.send('widget-data', { homing: false, emerge: true });
      this.forceNextBackdrop = true; this.startBackdrop();
    }, 16);
    return true;
  }
  // Gesto del avatar según cómo le hablan en el mini chat o cómo resultó lo pedido.
  setMood(mood) { if (mood) this.send('widget-data', { mood }); }
  // ---- Mini chat con la IA ----
  ensureChat() {
    if (this.chatWindow && !this.chatWindow.isDestroyed()) return this.chatWindow;
    const win = new BrowserWindow({
      width: CHAT_WIDTH, height: CHAT_SMALL, show: false, title: 'LumaCast · Chat',
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, skipTaskbar: true,
      resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true,
      webPreferences: { preload: path.join(__dirname, 'widget-chat-preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true }
    });
    win.setAlwaysOnTop(true, 'screen-saver'); win.setContentProtection(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    // Si el foco sale del chat y no vuelve a la burbuja, se cierra el menú (y con él el chat).
    win.on('blur', () => setTimeout(() => { if (this.chatOpen && !this.focusInside()) this.send('widget-close'); }, 60));
    win.on('closed', () => { if (this.chatWindow === win) { this.chatWindow = null; this.chatOpen = false; } });
    this.chatReady = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    void win.loadFile(path.join(__dirname, 'widget-chat.html'));
    this.chatWindow = win;
    return win;
  }
  focusInside() {
    const focused = BrowserWindow.getFocusedWindow();
    return !!focused && (focused === this.window || focused === this.chatWindow);
  }
  // Centro del avatar en la pantalla con el menú abierto (ver floatingMenuBounds).
  avatarCenter() {
    const bounds = this.window.getBounds();
    const orbX = Number.isFinite(this.orbX) ? this.orbX : bounds.width / 2, orbY = Number.isFinite(this.orbY) ? this.orbY : bounds.height / 2;
    return { x: bounds.x + orbX, y: bounds.y + orbY, menu: bounds };
  }
  placeChat() {
    const win = this.chatWindow;
    if (!this.chatOpen || !win || win.isDestroyed() || !this.alive) return;
    const center = this.avatarCenter(), display = screen.getDisplayMatching(center.menu);
    const box = ringBox(center.menu, { x: center.x - center.menu.x, y: center.y - center.menu.y }, this.ring);
    const { side, ...rect } = chatBounds(center, box, display, this.chatHeight);
    win.setBounds(rect);
    win.webContents.send('wchat-place', { below: side !== 'above', side });
  }
  toggleChat() {
    if (!this.expanded || this.docked) return false;
    this.touch();
    if (this.chatOpen) this.hideChat(); else this.showChat();
    return this.chatOpen;
  }
  showChat() {
    if (!this.chat || !this.alive) return;
    const win = this.ensureChat();
    this.chatOpen = true; this.chatHeight = CHAT_FULL;
    this.send('widget-data', { chatOpen: true });
    void this.chatReady.then(() => {
      if (!this.chatOpen || win.isDestroyed()) return;
      this.placeChat(); win.show(); win.moveTop(); win.focus();
      win.webContents.send('wchat-show');
    });
  }
  hideChat() {
    const was = this.chatOpen;
    this.chatOpen = false;
    if (was) this.send('widget-data', { chatOpen: false });
    if (this.chatWindow && !this.chatWindow.isDestroyed()) { this.chatWindow.webContents.send('wchat-hide'); this.chatWindow.hide(); }
  }
  // Borde iluminado: solo con el avatar flotando lejos de los bordes de la pantalla (no en la barra
  // de tareas, ni fijado arriba, ni pegado o cerca de los costados).
  nearEdge(display = this.displayFor(this.bar)) {
    if (!this.floating || this.docked || !this.bar) return true;
    const { bounds } = display, x = this.bar.x + AVATAR_X, y = this.bar.y + BAR_HEIGHT / 2, margin = ORB_SIZE / 2 + EDGE_GAP;
    return x - bounds.x < margin || bounds.x + bounds.width - x < margin || y - bounds.y < margin || bounds.y + bounds.height - y < margin;
  }
  // Avisos de la IA (lo que hizo en el equipo) también en el mini chat.
  chatPhase(phase) { if (this.chatWindow && !this.chatWindow.isDestroyed()) this.chatWindow.webContents.send('wchat-phase', phase); }
  chatNote(payload) { if (this.chatWindow && !this.chatWindow.isDestroyed()) this.chatWindow.webContents.send('wchat-note', payload); }
  // ---- Juegos y programas a pantalla completa ----
  // Mientras hay uno en la misma pantalla (o en modo exclusivo, en cualquiera), la barra se esconde y
  // no se reafirma encima: eso sacaba a los juegos de la pantalla completa y los minimizaba.
  onFullscreen({ mode, rect }) {
    this.fullscreenKnown = true;
    const covered = this.alive ? coversDisplay({ mode, rect }, this.window.getBounds(), screen) : mode > 0;
    if (covered === this.covered) return;
    this.covered = covered;
    if (!this.alive || !this.shouldShow) return;
    if (covered) {
      this.setHint(false); this.hideNotice(); this.hideShout(); this.hideChat();
      if (this.expanded) { this.expanded = false; this.send('widget-close'); }
      if (this.dragging) { clearInterval(this.dragTimer); this.dragTimer = null; this.dragging = false; }
      this.stopBackdrop(); this.stopLook(); this.window.hide(); this.place();
    } else { this.window.showInactive(); this.forceNextBackdrop = true; this.startBackdrop(); this.startLook(); this.pushState(); }
  }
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
    const { flip, docked, floating = false, orbX, orbY, ring, radius, full, spin, credit, ...bounds } = widgetBounds(display, this.expanded && !this.docked, this.bar || defaultBar(display), this.docked, this.menuSet);
    this.flip = flip; this.floating = floating;
    // Todo en reposo va a la rejilla de píxeles del escalado (barra, menú y círculo flotante).
    const aligned = alignToPixels(bounds, display);
    this.window.setBounds(aligned);
    // Dónde quedan el avatar y las burbujas dentro del menú abierto (el ajuste a píxeles puede correr la ventana).
    const dx = bounds.x - aligned.x, dy = bounds.y - aligned.y;
    this.orbX = orbX === undefined ? null : orbX + dx;
    this.orbY = orbY === undefined ? null : orbY + dy;
    this.ring = ring ? ring.map(p => ({ ...p, x: p.x + dx, y: p.y + dy })) : null;
    this.placeChat();
    this.send('widget-data', { docked: this.docked, floating, orbX: this.orbX, orbY: this.orbY, ...(this.ring ? { ring: this.ring, spin, credit: { x: credit.x + dx, y: credit.y + dy } } : {}), edge: this.nearEdge(display) });
  }
  // Arrastre: mientras se mantiene el clic la barra (o el menú fijado) se vuelve un círculo con
  // el avatar que sigue al cursor; la posición se lee en el proceso principal, así no se pierde
  // aunque el puntero salga de la ventana. Se envía la velocidad (para que el avatar se incline
  // y el círculo se estire) y si está en la zona superior (para avisar que se fijará el menú).
  dragStart() {
    if (!this.alive || this.homing) return false;
    this.touch();
    this.setHint(false); this.hideNotice();
    clearInterval(this.dragTimer);
    // Avatar flotante con el menú de burbujas abierto: se mueve todo junto y el menú sigue abierto.
    if (this.expanded && this.floating && !this.docked) return this.menuDragStart();
    this.expanded = false; this.hideChat();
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
      if (this.shouting) this.moveShout(orb, display);
      // Velocidad suavizada en px por cuadro de 16 ms (no depende de cuántas veces se llame):
      // el avatar se inclina y el círculo se estira con ella.
      const decay = Math.pow(0.9, elapsed / 16), gain = 16 / elapsed * 0.5;
      velocity = { vx: (orb.x - last.x) * gain + velocity.vx * decay, vy: (orb.y - last.y) * gain + velocity.vy * decay };
      last = orb; lastAt = now;
      const vx = Math.round(velocity.vx), vy = Math.round(velocity.vy);
      const top = orbNearTop(cursor, display);
      const level = shake.step(velocity, now);
      if (level !== shout) {
        const was = shout; shout = level; this.shoutLevel = level;
        if (shout && !was) this.showShout(orb, display); else if (!shout) this.endShout();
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
    const start = floatingMenuBounds(this.bar || defaultBar(startDisplay), startDisplay, this.menuSet);
    const orbCenter = { x: start.x + start.orbX, y: start.y + start.orbY };
    const grab = { x: startCursor.x - orbCenter.x, y: startCursor.y - orbCenter.y };
    this.menuGrab = grab;
    this.dragStep = (fromFrame = false) => {
      if (!this.alive || !this.dragging) return;
      const now = performance.now();
      if (fromFrame) lastTick = now; else if (now - lastTick < 40) return;
      const cursor = screen.getCursorScreenPoint(), display = screen.getDisplayNearestPoint(cursor);
      const bar = { x: Math.round(cursor.x - grab.x - AVATAR_X), y: Math.round(cursor.y - grab.y - BAR_HEIGHT / 2) };
      const { flip, orbX, orbY, ring, radius, full, spin, credit, floating, ...bounds } = floatingMenuBounds(bar, display, this.menuSet);
      this.window.setBounds(bounds);
      this.bar = bar; this.flip = flip; this.orbX = orbX; this.orbY = orbY; this.ring = ring;
      this.placeChat();
      const next = JSON.stringify([orbX, orbY, ring]);
      if (next !== key) { key = next; this.send('widget-data', { orbX, orbY, ring, spin, credit, flip }); }
    };
    this.dragTimer = setInterval(() => { if (!this.alive) return clearInterval(this.dragTimer); this.dragStep(false); }, 16);
    return true;
  }
  // ---- Ayuda al pasar el mouse: «Herramientas · clic izquierdo» y «Más opciones · clic derecho» ----
  // Va en la misma ventana aparte del globo (transparente y sin clics): así no parpadea ni
  // cambia el tamaño de la barra.
  setHint(on) {
    const blocked = this.dragging || this.shouting || this.noticing || this.expanded || this.docked || this.flying || !this.visible;
    if (!on || blocked) {
      if (this.hinting) { this.hinting = false; if (!this.shouting && !this.noticing && this.shoutWindow && !this.shoutWindow.isDestroyed()) this.shoutWindow.hide(); }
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
  // ---- Aviso hablado del avatar ----
  // Usa la ventana del globo; aquí sí recibe el clic (abre lo que anuncia). Devuelve false si la barra
  // está oculta u ocupada, para intentarlo más tarde.
  showNotice(text, onClick = () => {}) {
    if (!this.visible || this.covered || this.dragging || this.shouting || this.expanded || this.flying || this.homing || this.noticing) return false;
    this.setHint(false); this.ensureShout();
    this.noticing = onClick;
    void this.shoutReady.then(() => {
      const win = this.shoutWindow;
      if (this.noticing !== onClick || !this.visible || !win || win.isDestroyed()) return;
      const bar = this.window.getBounds(), { bounds } = screen.getDisplayMatching(bar);
      // La punta del globo señala al avatar: al centro si está solo en su círculo, a la izquierda en la barra.
      const avatar = bar.x + (bar.width <= ORB_SIZE + 2 ? bar.width / 2 : AVATAR_X);
      const below = bar.y - NOTICE_HEIGHT < bounds.y;
      const x = Math.round(Math.min(Math.max(avatar - NOTICE_WIDTH / 2, bounds.x), bounds.x + bounds.width - NOTICE_WIDTH));
      win.setBounds({ x, y: below ? bar.y + bar.height - 2 : bar.y - NOTICE_HEIGHT + 2, width: NOTICE_WIDTH, height: NOTICE_HEIGHT });
      win.setIgnoreMouseEvents(false);
      win.webContents.send('shout-notice', { text, below, tail: Math.round(avatar - x) });
      win.showInactive(); win.moveTop();
      clearTimeout(this.noticeTimer); this.noticeTimer = setTimeout(() => this.hideNotice(), NOTICE_READ);
    });
    return true;
  }
  hideNotice() {
    clearTimeout(this.noticeTimer); this.noticeTimer = null;
    if (!this.noticing) return;
    this.noticing = null;
    if (this.shoutWindow && !this.shoutWindow.isDestroyed()) { this.shoutWindow.setIgnoreMouseEvents(true); if (!this.shouting) this.shoutWindow.hide(); }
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
    const say = () => {
      const win = this.shoutWindow; if (!win || win.isDestroyed()) return;
      this.shoutText = shoutPick(this.shoutLevel >= 2 ? SHOUT_DIZZY_TEXTS : SHOUT_TEXTS, this.shoutText);
      win.webContents.send('shout-text', { text: this.shoutText, below: this.shoutBelow });
      this.shoutSaidAt = Date.now();
    };
    this.moveShout(orb, display);
    clearTimeout(this.shoutHide); this.shoutHide = null;
    // Ya visible (terminaba de leerse): sigue con el mensaje actual hasta su turno.
    if (this.shouting && this.shoutWindow?.isVisible()) { clearInterval(this.shoutTimer); this.shoutTimer = setInterval(say, SHOUT_READ); return; }
    void this.shoutReady.then(() => {
      if (!this.shouting) return;
      say(); this.shoutWindow.showInactive(); this.shoutWindow.moveTop();
      clearInterval(this.shoutTimer); this.shoutTimer = setInterval(say, SHOUT_READ);
    });
    this.shouting = true;
  }
  moveShout(orb, display) {
    const win = this.shoutWindow; if (!win || win.isDestroyed()) return;
    const { below, rect } = this.shoutRect(orb, display);
    if (below !== this.shoutBelow) { this.shoutBelow = below; win.webContents.send('shout-text', { text: '', below }); }
    win.setBounds(rect);
  }
  // Dejó de sacudirla (o la soltó): el último mensaje queda a la vista hasta completar SHOUT_READ.
  endShout() {
    if (!this.shouting) return;
    clearInterval(this.shoutTimer); this.shoutTimer = null; clearTimeout(this.shoutHide);
    const wait = Math.max(0, (this.shoutSaidAt || 0) + SHOUT_READ - Date.now());
    this.shoutHide = setTimeout(() => { this.shoutHide = null; this.hideShout(); }, wait);
  }
  hideShout() {
    clearTimeout(this.shoutHide); this.shoutHide = null;
    this.shouting = false; clearInterval(this.shoutTimer); this.shoutTimer = null;
    if (this.shoutWindow && !this.shoutWindow.isDestroyed()) this.shoutWindow.hide();
  }
  dragEnd() {
    clearInterval(this.dragTimer); this.dragTimer = null;
    const wasDragging = this.dragging; this.dragging = false;
    this.endShout();
    if (!this.alive) return null;
    if (this.menuDrag) {
      this.menuDrag = false;
      const cursor = screen.getCursorScreenPoint(), grab = this.menuGrab || { x: 0, y: 0 };
      const point = { x: cursor.x - grab.x, y: cursor.y - grab.y };
      const display = screen.getDisplayNearestPoint(point), drop = dropAt(point, display);
      this.bar = drop.bar; this.docked = drop.docked;
      if (drop.docked) { this.expanded = false; this.hideChat(); }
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
      // Últimas lecturas al soltar (para revisar en las pruebas por qué se lanzó o no).
      this.lastDrop = { now, samples: (this.throwSamples || []).slice(-16), thrown: thrown ? thrown.side : null };
      this.throwSamples = null; this.shake = null;
      if (thrown) { this.hideShout(); this.throwTo(thrown, point, display, dizzy); return { ...drop.bar, docked: false, thrown: thrown.side, dizzy }; }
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
    const next = () => { this.backdropTimer = setTimeout(() => this.startBackdrop(), this.dragging ? 300 : 2000); };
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
    // Al perder el foco se cierra el menú, salvo que el foco pase al mini chat.
    window.on('blur', () => setTimeout(() => { if (this.expanded && !this.focusInside()) this.send('widget-close'); }, 60));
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
    // El globo (sacudidas y ayuda al pasar el mouse) ya no se crea de antemano: ~100 MB menos.
    // Se crea al primer uso (arrastre o mouse encima de la barra).
    return window;
  }
  show() {
    clearTimeout(this.releaseTimer);
    if (this.alive && this.window.webContents.isCrashed()) this.window.destroy();
    const window = this.create();
    clearInterval(this.dragTimer); this.dragTimer = null; this.dragging = false;
    this.expanded = false; this.place();
    const reveal = () => {
      if (!this.alive || this.window !== window) return;
      // La barra de tareas de Windows pasa al frente al pulsarla: se reafirma la barra flotante encima.
      clearInterval(this.keepTop);
      this.keepTop = setInterval(() => { if (this.visible && this.fullscreenKnown && !this.covered && !this.expanded && !this.dragTimer) { window.setAlwaysOnTop(true, 'screen-saver'); window.moveTop(); } }, 1500);
      this.sampler.host.watchFullscreen(this.fullscreenChanged ||= change => this.onFullscreen(change));
      if (this.covered) return;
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
        if (this.alive && this.window === window && this.shouldShow && !this.covered && !window.isVisible()) { window.showInactive(); window.moveTop(); }
      }, 700);
    };
    this.shouldShow = true;
    if (window.webContents.isLoading()) window.webContents.once('did-finish-load', reveal); else reveal();
  }
  hide() {
    this.hideChat(); this.hideNotice();
    this.sampler.host.unwatchFullscreen(this.fullscreenChanged); this.covered = false; this.fullscreenKnown = false;
    this.shouldShow = false; clearTimeout(this.revealCheck); this.stopBackdrop(); this.stopLook();
    clearInterval(this.keepTop); clearInterval(this.dragTimer); this.dragTimer = null; this.dragging = false;
    if (!this.alive) return;
    this.expanded = false; this.window.hide(); this.place();
    // Si la barra sigue oculta un rato (LumaCast abierto), se liberan sus ventanas (~200 MB) y se
    // vuelven a crear al minimizar de nuevo.
    clearTimeout(this.releaseTimer);
    this.releaseTimer = setTimeout(() => this.release(), RELEASE_AFTER);
    this.releaseTimer.unref?.();
  }
  release() {
    if (this.shouldShow) return;
    this.hideShout();
    if (this.shoutWindow && !this.shoutWindow.isDestroyed()) this.shoutWindow.destroy();
    this.shoutWindow = null; this.shoutReady = null;
    if (this.chatWindow && !this.chatWindow.isDestroyed()) this.chatWindow.destroy();
    this.chatWindow = null; this.chatReady = null;
    if (this.alive && !this.window.isVisible()) this.window.destroy();
  }
  setExpanded(value, set = 'tools') {
    if (!this.alive || this.homing) return { expanded: false, flip: false };
    this.touch();
    if (value) { this.setHint(false); this.hideNotice(); }
    if (this.docked) return { expanded: false, flip: false, docked: true };
    this.expanded = !!value;
    if (this.expanded) this.menuSet = set === 'settings' ? 'settings' : 'tools';
    // El mini chat se abre con la burbuja de Gemini; al cerrar el menú (o cambiar al otro) se oculta.
    if (!this.expanded || set !== 'tools') this.hideChat();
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
  // Burbujas elegidas por la persona (editor en LumaCast): se guardan en este equipo.
  get tools() { return [...chosenTools]; }
  setTools(ids) {
    chosenTools = Bubbles.clean(ids);
    if (this.bubblesFile) { fs.mkdirSync(path.dirname(this.bubblesFile), { recursive: true }); fs.writeFileSync(this.bubblesFile + '.tmp', JSON.stringify({ tools: chosenTools })); fs.renameSync(this.bubblesFile + '.tmp', this.bubblesFile); }
    this.send('widget-data', { tools: chosenTools }); if (this.visible && !this.dragging && !this.flying && !this.homing) this.place();
    return this.tools;
  }
  setHiddenTools(ids) { hiddenTools = ids.filter(id => [...Bubbles.IDS, ...Bubbles.SETTINGS].includes(id)); if (this.visible && !this.dragging && !this.flying && !this.homing) this.place(); }
  pushState() { this.send('widget-data', { ...this.getState(), ...this.data, docked: this.docked, floating: !!this.floating && !this.docked, edge: this.nearEdge(), ...(this.backdrop ? { backdrop: this.backdrop } : {}) }); }
  dispose() {
    clearInterval(this.idleTimer); this.hideChat(); this.hideNotice(); ipcMain.removeHandler('shout-click');
    if (this.chatWindow && !this.chatWindow.isDestroyed()) this.chatWindow.destroy();
    for (const name of ['wchat-grow', 'wchat-close', 'wchat-send', 'wchat-list', 'wchat-get', 'wchat-repair', 'wchat-open', 'widget-activity', 'widget-hint']) ipcMain.removeHandler(name);
    this.sampler.host.unwatchFullscreen(this.fullscreenChanged);
    this.shouldShow = false; clearTimeout(this.revealCheck); this.stopBackdrop(); this.stopLook();
    clearInterval(this.keepTop); clearInterval(this.dragTimer); clearInterval(this.flight); this.hideShout(); if (this.shoutWindow && !this.shoutWindow.isDestroyed()) this.shoutWindow.destroy();
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(event, this.reposition);
    for (const name of ['widget-state', 'widget-expand', 'widget-collapse', 'widget-command', 'widget-drag-start', 'widget-drag-end']) ipcMain.removeHandler(name);
    ipcMain.removeListener('widget-drag-tick', this.onDragTick);
    if (this.alive) this.window.destroy();
  }
}

module.exports = { MENU_SIZES, SHOUT_TEXTS, SHOUT_DIZZY_TEXTS, shoutPick, MENU_SIZE, MENU_SETS, ringLayout, creditSpot, ringBox, floatingMenuBounds, EDGE_GAP, chatBounds, CHAT_WIDTH, CHAT_SMALL, CHAT_FULL, MENU_WIDTH, WIDGET_IDLE, shakeTracker, throwSide, SHOUT_PAD, FLOAT_PAD, FloatingWidget, BackdropSampler, onTaskbar, pixelStep, alignToPixels, DOCK_TOP, backdropStats, backdropMode, widgetBounds, orbBounds, orbNearTop, dropAt, ORB_SIZE, DOCK_ZONE, AVATAR_X, defaultBar, clampBar, nearTop, dockWidth, BAR_WIDTH, BAR_HEIGHT, EXPANDED_HEIGHT, DOCK_WIDTH, DOCK_COMPACT_WIDTH, DOCK_HEIGHT, DOCK_EDGE };
