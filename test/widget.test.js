const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
// floating-widget.js requiere electron; para probar la posición basta un sustituto mínimo.
const original = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? { BrowserWindow: class {}, screen: { on() {} }, ipcMain: { handle() {} } } : original.call(this, request, ...rest); };
const { pixelStep, alignToPixels, DOCK_TOP, widgetBounds, nearTop, orbBounds, dropAt, ORB_SIZE, AVATAR_X, FLOAT_PAD, BAR_HEIGHT, EXPANDED_HEIGHT, BAR_WIDTH, DOCK_WIDTH, DOCK_COMPACT_WIDTH, DOCK_HEIGHT } = require('../src/floating-widget');
Module._load = original;
const { networkRate, describeWeather } = require('../src/widget-services');

test('la barra queda dentro de la barra de tareas, en la esquina izquierda', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  const bar = widgetBounds(display);
  assert.deepEqual(bar, { x: 8, y: 1032 + (48 - BAR_HEIGHT) / 2, width: BAR_WIDTH, height: BAR_HEIGHT, flip: false });
  const open = widgetBounds(display, true);
  assert.equal(open.height, EXPANDED_HEIGHT);
  assert.equal(open.y + open.height, bar.y + bar.height, 'Al expandirse crece hacia arriba sin mover la barra');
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
  assert.equal(top.flip, true); assert.equal(top.y, 30 - FLOAT_PAD, 'La barra queda arriba y las burbujas debajo (con margen para el resplandor)');
  const middle = widgetBounds(display, true, { x: 400, y: 600 });
  assert.equal(middle.flip, false); assert.equal(middle.y + middle.height, 600 + BAR_HEIGHT + FLOAT_PAD);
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
  assert.equal(widgetBounds(display, true, { x: 800, y: 500 }).orbX, AVATAR_X, 'Lejos de los bordes queda al centro');
});

test('sacudidas: reclama a los 0,4 s y queda mareado tras 3 s seguidos', () => {
  const { shakeTracker } = require('../src/floating-widget');
  const shake = shakeTracker(); let level = 0, t = 0;
  for (; t <= 3400; t += 16) level = shake.step({ vx: Math.floor(t / 120) % 2 ? 20 : -20, vy: 0 }, t);
  assert.equal(level, 2, 'Más de 3 s sacudiendo');
  assert.equal(shake.dizzy(t), true);
  const calm = shakeTracker(); let calmLevel = 0;
  for (let s = 0; s <= 3200; s += 16) calmLevel = Math.max(calmLevel, calm.step({ vx: 20, vy: 0 }, s));
  assert.equal(calmLevel, 0, 'Moverla en una dirección no es sacudirla');
  assert.equal(calm.dizzy(3200), false);
});

test('lanzamiento: rápido hacia un costado se pega; lento o vertical no', () => {
  const { throwSide } = require('../src/floating-widget');
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  const path = (dx, dy) => Array.from({ length: 8 }, (_, i) => ({ t: 1000 + i * 16, x: 900 + dx * i * 16, y: 500 + dy * i * 16 }));
  assert.equal(throwSide(path(2, 0.2), 1112, display).side, 'right');
  assert.equal(throwSide(path(-2.5, 0), 1112, display).side, 'left');
  assert.equal(throwSide(path(0.5, 0), 1112, display), null, 'Lento');
  assert.equal(throwSide(path(1.4, 3), 1112, display), null, 'Hacia abajo');
});
