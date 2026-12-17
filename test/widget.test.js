const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
// floating-widget.js requiere electron; para probar la posición basta un sustituto mínimo.
const original = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? { BrowserWindow: class {}, screen: { on() {} }, ipcMain: { handle() {} } } : original.call(this, request, ...rest); };
const { widgetBounds, nearTop, orbBounds, dropAt, ORB_SIZE, BAR_HEIGHT, EXPANDED_HEIGHT, BAR_WIDTH, DOCK_WIDTH, DOCK_COMPACT_WIDTH, DOCK_HEIGHT } = require('../src/floating-widget');
Module._load = original;
const { networkRate, describeWeather } = require('../src/widget-services');

test('la barra queda dentro de la barra de tareas, en la esquina izquierda', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  const bar = widgetBounds(display);
  assert.deepEqual(bar, { x: 8, y: 1034, width: BAR_WIDTH, height: BAR_HEIGHT, flip: false });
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
  assert.deepEqual(widgetBounds(display, false, { x: 5000, y: -50 }), { x: 1920 - BAR_WIDTH, y: 0, width: BAR_WIDTH, height: BAR_HEIGHT, flip: false });
  const top = widgetBounds(display, true, { x: 400, y: 30 });
  assert.equal(top.flip, true); assert.equal(top.y, 30, 'La barra queda arriba y las burbujas debajo');
  const middle = widgetBounds(display, true, { x: 400, y: 600 });
  assert.equal(middle.flip, false); assert.equal(middle.y + middle.height, 600 + BAR_HEIGHT);
});

test('junto al borde superior la barra se fija como menú horizontal', () => {
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
  assert.equal(nearTop({ x: 500, y: 0 }, display), true);
  assert.equal(nearTop({ x: 500, y: 30 }, display), true);
  assert.equal(nearTop({ x: 500, y: 80 }, display), false);
  assert.deepEqual(widgetBounds(display, false, { x: 500, y: 0 }, true), { x: 500, y: 2, width: DOCK_WIDTH, height: DOCK_HEIGHT, flip: false, docked: true });
  // No se sale por la derecha y no se despliega en burbujas aunque se pida expandir.
  assert.equal(widgetBounds(display, true, { x: 1800, y: 0 }, true).x, 1920 - DOCK_WIDTH);
  assert.equal(widgetBounds(display, true, { x: 1800, y: 0 }, true).height, DOCK_HEIGHT);
  // Pantalla angosta: menú compacto con solo iconos.
  const small = { bounds: { x: 0, y: 0, width: 1024, height: 768 }, workArea: { x: 0, y: 0, width: 1024, height: 728 } };
  assert.equal(widgetBounds(small, false, { x: 0, y: 0 }, true).width, DOCK_COMPACT_WIDTH);
  // Segunda pantalla arriba a la izquierda (coordenadas negativas).
  const second = { bounds: { x: -1280, y: -200, width: 1280, height: 1024 }, workArea: { x: -1280, y: -200, width: 1280, height: 984 } };
  assert.equal(nearTop({ x: -900, y: -190 }, second), true);
  assert.equal(widgetBounds(second, false, { x: -900, y: -190 }, true).y, -198);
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
  assert.deepEqual(dropAt({ x: 700, y: 600 }, display), { docked: false, bar: { x: 700 - 24, y: 600 - BAR_HEIGHT / 2 } });
});
