const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
// floating-widget.js requiere electron; para probar la posición basta un sustituto mínimo.
const original = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? { BrowserWindow: class {}, screen: { on() {} }, ipcMain: { handle() {} } } : original.call(this, request, ...rest); };
const { pixelStep, alignToPixels, DOCK_TOP, widgetBounds, nearTop, orbBounds, dropAt, ORB_SIZE, AVATAR_X, FLOAT_PAD, BAR_HEIGHT, EXPANDED_HEIGHT, BAR_WIDTH, DOCK_WIDTH, DOCK_COMPACT_WIDTH, DOCK_HEIGHT, MENU_WIDTH, chatBounds, CHAT_WIDTH } = require('../src/floating-widget');

test('mini chat: al lado del anillo de burbujas, sin taparlas y dentro del área de trabajo', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  const middle = chatBounds({ x: 800, y: 400 }, { x: 680, y: 280, width: 240, height: 240 }, display, 360);
  assert.equal(middle.side, 'right'); assert.equal(middle.x, 680 + 240 + 10); assert.equal(middle.y, 400 - 180);
  const right = chatBounds({ x: 1880, y: 400 }, { x: 1700, y: 280, width: 210, height: 240 }, display, 360);
  assert.equal(right.side, 'left'); assert.equal(right.x + CHAT_WIDTH + 10, 1700);
  const corner = chatBounds({ x: 30, y: 1060 }, { x: 6, y: 850, width: 230, height: 230 }, display, 360);
  assert.equal(corner.side, 'right'); assert.equal(corner.y + 360, 1032 - 4, 'Sobre la barra de tareas');
});
test('anillo de burbujas: en orden desde Inicio, rodea el avatar o forma un arco seguido junto a los bordes', () => {
  const { floatingMenuBounds, MENU_SETS, defaultBar } = require('../src/floating-widget');
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  const spots = { centro: { x: 800, y: 500 }, izquierda: { x: -10, y: 500 }, derecha: { x: 1890, y: 500 }, arriba: { x: 800, y: 40 }, esquina: defaultBar(display), 'abajo a la derecha': { x: 1880, y: 1040 } };
  for (const [name, bar] of Object.entries(spots)) for (const set of ['tools', 'settings']) {
    const menu = floatingMenuBounds(bar, display, set), ring = menu.ring, ids = MENU_SETS[set];
    assert.deepEqual(ring.map(p => p.id), ids, name + ': en orden, empezando por ' + ids[0]);
    const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
    const orb = { x: menu.orbX, y: menu.orbY };
    // Un solo anillo: todas a la misma distancia del avatar.
    for (const p of ring) assert.ok(Math.abs(dist(p, orb) - menu.radius) <= 1.5, name + ': un solo anillo ' + p.id);
    // Separadas por igual y sin tocarse.
    const gaps = ring.slice(1).map((p, i) => dist(p, ring[i]));
    assert.ok(Math.min(...gaps) >= 60, name + ': no se tocan ' + gaps);
    assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 2, name + ': separación pareja ' + gaps);
    // Enteras dentro de la ventana (y de la pantalla).
    for (const p of ring) assert.ok(p.x >= 30 && p.x <= menu.width - 30 && p.y >= 44 && p.y <= menu.height - 30, name + ': dentro ' + JSON.stringify(p));
    assert.ok(menu.x >= 0 && menu.y >= 0 && menu.x + menu.width <= 1920 && menu.y + menu.height <= 1080);
  }
  // Lejos de los bordes rodean al avatar por completo, con Inicio arriba.
  const center = floatingMenuBounds(spots.centro, display, 'tools');
  assert.equal(center.ring[0].a, 90, 'Inicio arriba');
  const angles = center.ring.map(p => p.a);
  assert.ok(angles.some(a => a > 180 && a < 360), 'También bajo el avatar');
});
Module._load = original;
const { networkRate, describeWeather } = require('../src/widget-services');

test('la barra queda dentro de la barra de tareas, en la esquina izquierda', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  const bar = widgetBounds(display);
  assert.deepEqual(bar, { x: 8, y: 1032 + (48 - BAR_HEIGHT) / 2, width: BAR_WIDTH, height: BAR_HEIGHT, flip: false });
  const open = widgetBounds(display, true);
  assert.equal(open.height, EXPANDED_HEIGHT);
  assert.ok(open.y + open.height <= 1080 && open.y + open.height >= bar.y + bar.height - 2, 'Al expandirse crece hacia arriba, dentro de la pantalla');
  assert.equal(open.x + open.orbX, bar.x + AVATAR_X, 'El avatar no se mueve de lado al abrir el menú');
  assert.equal(open.width, MENU_WIDTH);
});
test('con la barra de tareas oculta queda sobre el área de trabajo', () => {
  const display = { bounds: { x: 1920, y: 0, width: 1366, height: 768 }, workArea: { x: 1920, y: 0, width: 1366, height: 768 } };
  assert.deepEqual(widgetBounds(display), { x: 1928, y: 768 - BAR_HEIGHT - 8, width: BAR_WIDTH, height: BAR_HEIGHT, flip: false });
});
test('velocidad de red en MB/s a partir de bytes acumulados', () => {
  assert.deepEqual(networkRate({ rx: 0, tx: 0, at: 0 }, { rx: 2e6, tx: 5e5, at: 1000 }), { down: 2, up: 0.5 });
  assert.deepEqual(networkRate(null, { rx: 1, tx: 1, at: 1 }), { down: 0, up: 0 });
  assert.deepEqual(networkRate({ rx: 9e9, tx: 9e9, at: 0 }, { rx: 1, tx: 1, at: 1000 }), { down: 0, up: 0 }, 'Contadores reiniciados');
});
test('códigos de clima de Open-Meteo', () => {
  assert.deepEqual(describeWeather(0, true), { text: 'Despejado', icon: 'sun' });
  assert.deepEqual(describeWeather(0, false), { text: 'Despejado', icon: 'moon' });
  assert.deepEqual(describeWeather(63), { text: 'Lluvia', icon: 'rain' });
  assert.deepEqual(describeWeather(95), { text: 'Tormenta', icon: 'storm' });
  assert.deepEqual(describeWeather(999), { text: 'Clima', icon: 'cloud' });
});

test('posición elegida: se mantiene dentro de la pantalla y abre hacia abajo cerca del borde superior', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  // Fuera de la barra de tareas y cerrada: solo el círculo del avatar, dentro de la pantalla.
  const orb = widgetBounds(display, false, { x: 5000, y: -50 });
  assert.equal(orb.floating, true); assert.equal(orb.width, ORB_SIZE); assert.equal(orb.height, ORB_SIZE);
  assert.equal(orb.x, 1920 - ORB_SIZE); assert.equal(orb.y, 0);
  const free = widgetBounds(display, false, { x: 400, y: 600 });
  assert.equal(free.x + ORB_SIZE / 2, 400 + AVATAR_X, 'El círculo queda donde estaba el avatar');
  assert.equal(free.y + ORB_SIZE / 2, 600 + BAR_HEIGHT / 2);
  assert.equal(widgetBounds(display).floating, undefined, 'Sobre la barra de tareas se ve la barra completa');
  const top = widgetBounds(display, true, { x: 400, y: 30 });
  assert.equal(top.y, 0, 'Cerca del borde superior el menú queda dentro de la pantalla');
  assert.ok(top.ring.every(p => p.a > 180 || p.a < 0 || p.y > top.orbY - 60), 'Las burbujas se abren hacia abajo y los lados');
  const middle = widgetBounds(display, true, { x: 400, y: 600 });
  assert.equal(middle.y + middle.orbY, 600 + BAR_HEIGHT / 2, 'El avatar no se mueve al abrir');
});

test('junto al borde superior la barra se fija como menú horizontal', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  assert.equal(nearTop({ x: 500, y: 0 }, display), true);
  assert.equal(nearTop({ x: 500, y: 30 }, display), true);
  assert.equal(nearTop({ x: 500, y: 80 }, display), false);
  assert.deepEqual(widgetBounds(display, false, { x: 500, y: 0 }, true), { x: 500, y: DOCK_TOP, width: DOCK_WIDTH, height: DOCK_HEIGHT, flip: false, docked: true });
  // No se sale por la derecha y no se despliega en burbujas aunque se pida expandir.
  assert.equal(widgetBounds(display, true, { x: 1800, y: 0 }, true).x, 1920 - DOCK_WIDTH);
  assert.equal(widgetBounds(display, true, { x: 1800, y: 0 }, true).height, DOCK_HEIGHT);
  // Pantalla angosta: menú compacto con solo iconos.
  const small = { bounds: { x: 0, y: 0, width: 900, height: 600 }, workArea: { x: 0, y: 0, width: 900, height: 560 } };
  assert.equal(widgetBounds(small, false, { x: 0, y: 0 }, true).width, DOCK_COMPACT_WIDTH);
  // Segunda pantalla arriba a la izquierda (coordenadas negativas).
  const second = { bounds: { x: -1280, y: -200, width: 1280, height: 1024 }, workArea: { x: -1280, y: -200, width: 1280, height: 984 } };
  assert.equal(nearTop({ x: -900, y: -190 }, second), true);
  assert.equal(widgetBounds(second, false, { x: -900, y: -190 }, true).y, -200 + DOCK_TOP);
});

test('círculo de arrastre: sigue al cursor y al soltarlo arriba fija el menú centrado ahí', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  assert.deepEqual(orbBounds({ x: 500, y: 500 }, display), { x: 500 - ORB_SIZE / 2, y: 500 - ORB_SIZE / 2, width: ORB_SIZE, height: ORB_SIZE });
  assert.deepEqual(orbBounds({ x: 2, y: 2 }, display), { x: 0, y: 0, width: ORB_SIZE, height: ORB_SIZE }, 'No sale de la pantalla');
  // Arriba: menú centrado en el punto donde se soltó; en los extremos queda pegado al borde.
  const middle = dropAt({ x: 960, y: 20 }, display);
  assert.equal(middle.docked, true);
  assert.equal(widgetBounds(display, false, middle.bar, true).x, 960 - DOCK_WIDTH / 2);
  assert.equal(widgetBounds(display, false, dropAt({ x: 1910, y: 10 }, display).bar, true).x, 1920 - DOCK_WIDTH, 'Extremo derecho');
  assert.equal(widgetBounds(display, false, dropAt({ x: 5, y: 10 }, display).bar, true).x, 0, 'Extremo izquierdo');
  // En otro lugar: barra compacta con el avatar donde estaba el círculo.
  assert.deepEqual(dropAt({ x: 700, y: 600 }, display), { docked: false, bar: { x: 700 - AVATAR_X, y: 600 - BAR_HEIGHT / 2 } });
  // Soltada sobre la barra de tareas (incluso en el borde inferior): la barra queda completa dentro de ella.
  for (const y of [1040, 1079]) assert.deepEqual(dropAt({ x: 700, y }, display).bar, { x: 700 - AVATAR_X, y: widgetBounds(display).y }, 'Abajo por completo con y=' + y);
});

test('fondo adaptativo: claro, oscuro o mixto según el brillo detrás de la barra', () => {
  const { backdropStats, backdropMode } = (() => { const original2 = Module._load; Module._load = function (request, ...rest) { return request === 'electron' ? { BrowserWindow: class {}, screen: { on() {} }, ipcMain: { handle() {} } } : original2.call(this, request, ...rest); }; try { return require('../src/floating-widget'); } finally { Module._load = original2; } })();
  const fill = (b, g, r, n = 50) => Buffer.from(Array.from({ length: n }, () => [b, g, r, 255]).flat());
  assert.equal(backdropMode(backdropStats(fill(245, 245, 245))), 'light', 'Blanco');
  assert.equal(backdropMode(backdropStats(fill(20, 20, 24))), 'dark', 'Negro');
  assert.equal(backdropMode(backdropStats(fill(128, 128, 128))), 'mixed', 'Gris medio');
  assert.equal(backdropMode(backdropStats(Buffer.concat([fill(250, 250, 250, 25), fill(10, 10, 10, 25)]))), 'mixed', 'Con detalle (texto, imágenes)');
  // Margen: cerca del límite se mantiene el modo actual para no parpadear.
  assert.equal(backdropMode({ mean: 0.6, spread: 0.05 }, 'light'), 'light');
  assert.equal(backdropMode({ mean: 0.6, spread: 0.05 }, 'mixed'), 'mixed');
  assert.equal(backdropMode(null, 'dark'), 'dark');
});

test('comuna exacta desde la geocodificación inversa', () => {
  const { placeName } = require('../src/widget-services');
  const reverse = { city: 'Santiago', locality: 'Barrio Bellavista', principalSubdivision: 'Región Metropolitana', localityInfo: { administrative: [
    { name: 'Chile', adminLevel: 2 }, { name: 'Región Metropolitana de Santiago', adminLevel: 4 }, { name: 'Provincia de Santiago', adminLevel: 6 }, { name: 'Providencia', adminLevel: 8 }, { name: 'Bellavista', adminLevel: 10 }
  ] } };
  assert.equal(placeName(reverse), 'Providencia');
  assert.equal(placeName({ city: 'Santiago', locality: 'Ñuñoa' }), 'Ñuñoa');
  assert.equal(placeName({ city: 'Valparaíso' }), 'Valparaíso');
  assert.equal(placeName(null), '');
});

test('Barra: posiciones finales sobre la rejilla de píxeles del escalado de Windows', () => {
  assert.equal(pixelStep(1), 1);
  assert.equal(pixelStep(1.25), 4);
  assert.equal(pixelStep(1.5), 2);
  assert.equal(pixelStep(1.75), 4);
  assert.equal(pixelStep(2), 1);
  const display = { scaleFactor: 1.25, bounds: { x: 0, y: 0, width: 1536, height: 864 } };
  assert.deepEqual(alignToPixels({ x: 979, y: 3, width: 320, height: 40 }, display), { x: 980, y: 4, width: 320, height: 40 });
  // Nunca se sale de la pantalla al ajustar.
  assert.deepEqual(alignToPixels({ x: 1216, y: 823, width: 320, height: 40 }, display), { x: 1216, y: 824, width: 320, height: 40 });
  const right = alignToPixels({ x: 1215, y: 0, width: 320, height: 40 }, display);
  assert.ok(right.x + 320 <= 1536 && right.x % 4 === 0, JSON.stringify(right));
  // Toda medida * 1,25 da píxeles enteros: la ventana no cambia de tamaño al moverla.
  for (const size of [320, 40, 232, 840, 500, 48, 60]) assert.equal((size * 1.25) % 1, 0, String(size));
});

test('avatar flotante junto a un costado: al abrir el menú el avatar no se mueve', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  const closed = widgetBounds(display, false, { x: 1920 - 40 - AVATAR_X, y: 500 });
  const open = widgetBounds(display, true, { x: 1920 - 40 - AVATAR_X, y: 500 });
  assert.equal(open.x + open.width, 1920, 'El menú queda dentro de la pantalla');
  assert.equal(open.x + open.orbX, closed.x + ORB_SIZE / 2, 'El avatar queda en el mismo lugar');
  const left = widgetBounds(display, true, { x: 10 - AVATAR_X, y: 500 });
  assert.equal(left.x, 0); assert.equal(left.orbX, ORB_SIZE / 2, 'Junto al borde izquierdo');
  assert.equal(widgetBounds(display, true, { x: 800, y: 500 }).orbX, MENU_WIDTH / 2, 'Lejos de los bordes queda al centro');
});

test('sacudidas: reclama entre 1 y 2 s y queda mareado tras 2 s seguidos', () => {
  const { shakeTracker } = require('../src/floating-widget');
  const shake = shakeTracker(); let level = 0, t = 0, talk = null;
  for (; t <= 2600; t += 16) { level = shake.step({ vx: Math.floor(t / 120) % 2 ? 20 : -20, vy: 0 }, t); if (level && talk === null) talk = t; }
  assert.ok(talk >= 1000 && talk <= 2000, 'Reclama a los ' + talk + ' ms');
  assert.equal(level, 2, '2 s sacudiendo');
  assert.equal(shake.dizzy(t), true);
  const calm = shakeTracker(); let calmLevel = 0;
  for (let s = 0; s <= 3200; s += 16) calmLevel = Math.max(calmLevel, calm.step({ vx: 20, vy: 0 }, s));
  assert.equal(calmLevel, 0, 'Moverla en una dirección no es sacudirla');
  assert.equal(calm.dizzy(3200), false);
});

test('lanzamiento: solo un golpe brusco al soltar; moverla de lugar (aunque sea rápido) no la lanza', () => {
  const { throwSide } = require('../src/floating-widget');
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  // Recorrido con velocidad por cuadro (px/ms) dada por speed(i); 16 ms por cuadro.
  const path = (speed, dy = 0, frames = 20) => { let x = 600; return Array.from({ length: frames }, (_, i) => { x += speed(i, frames) * 16; return { t: 1000 + i * 16, x, y: 500 + dy * i * 16 }; }); };
  const end = samples => samples[samples.length - 1].t + 8;
  const flick = path(i => i < 12 ? 0.3 : 3.2);
  assert.equal(throwSide(flick, end(flick), display).side, 'right', 'Golpe brusco a la derecha');
  const flickLeft = path(i => i < 12 ? -0.2 : -2.8);
  assert.equal(throwSide(flickLeft, end(flickLeft), display).side, 'left');
  const steady = path(() => 2.6);
  assert.equal(throwSide(steady, end(steady), display).side, 'right', 'Rápido y sin frenar hasta soltar');
  // Moverla rápido y frenar al llegar al lugar: no es un lanzamiento.
  const placing = path((i, n) => 3 * (1 - i / n));
  assert.equal(throwSide(placing, end(placing), display), null, 'Frena antes de soltar');
  const moderate = path(() => 1.6);
  assert.equal(throwSide(moderate, end(moderate), display), null, 'Moverla a velocidad normal');
  const stopped = path((i, n) => i < n - 4 ? 3 : 0);
  assert.equal(throwSide(stopped, end(stopped), display), null, 'Se detuvo y la soltó');
  const short = path((i, n) => i < n - 3 ? 0 : 2.5);
  assert.equal(throwSide(short, end(short), display), null, 'Un tirón corto (menos de 180 px)');
  const down = path(() => 2.4, 3);
  assert.equal(throwSide(down, end(down), display), null, 'Hacia abajo');
});

test('sacudida: frases al azar sin repetir la anterior, cortas para el globo, y de mareo aparte', () => {
  const { SHOUT_TEXTS, SHOUT_DIZZY_TEXTS, shoutPick } = require('../src/floating-widget');
  assert.ok(SHOUT_TEXTS.length >= 12 && SHOUT_DIZZY_TEXTS.length >= 6);
  for (const text of [...SHOUT_TEXTS, ...SHOUT_DIZZY_TEXTS]) assert.ok(text.length <= 18, 'cabe en el globo: ' + text);
  let previous = '', seen = new Set();
  for (let i = 0; i < 200; i++) { const text = shoutPick(SHOUT_TEXTS, previous); assert.notEqual(text, previous); previous = text; seen.add(text); }
  assert.ok(seen.size >= SHOUT_TEXTS.length - 2, 'salen casi todas');
  assert.equal(shoutPick(['a', 'b'], 'a', () => 0.99), 'b');
});
