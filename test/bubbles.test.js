const test = require('node:test'), assert = require('node:assert/strict'), Module = require('node:module');
const load = Module._load; Module._load = (id, ...rest) => (id === 'electron' ? { BrowserWindow: class {}, screen: { on() {} }, ipcMain: { handle() {} } } : load(id, ...rest)); const { ringLayout, floatingMenuBounds, defaultBar } = require('../src/floating-widget'); Module._load = load;
const Bubbles = require('../src/bubbles'), display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1032 } };
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
test('burbujas elegidas: solo del catálogo, sin repetir y nunca vacías', () => {
  assert.deepEqual(Bubbles.clean(['tool-record', 'tool-record', 'otra', 'tool-home']), ['tool-record', 'tool-home']);
  for (const bad of [null, [], ['nada'], 'x']) assert.deepEqual(Bubbles.clean(bad), Bubbles.DEFAULT);
  assert.ok(Bubbles.CATALOG.every(item => item.name && item.icon)); assert.equal(new Set(Bubbles.IDS).size, Bubbles.IDS.length);
});
test('muchas burbujas en un costado o una esquina: se ven las que caben sin tocarse y el resto gira', () => {
  const size = { width: 320, height: 320 }, all = Bubbles.IDS;
  for (const [name, orb] of Object.entries({ izquierda: { x: 30, y: 160 }, derecha: { x: 290, y: 160 }, 'abajo a la izquierda': { x: 30, y: 296 }, 'abajo a la derecha': { x: 290, y: 296 } })) {
    const ring = ringLayout(all, orb, size); assert.ok(ring.spin, name); const { slots, start, step, radius } = ring.spin; console.log(name, slots, radius);
    assert.ok(slots >= 4 && slots < all.length, name + ' ' + slots); assert.deepEqual(ring.points.map(p => p.id), all.slice(0, slots));
    for (const p of ring.points) assert.ok(p.x >= 30 && p.x <= 290 && p.y >= 44 && p.y <= 290, name + JSON.stringify(p));
    for (let i = 1; i < slots; i++) assert.ok(dist(ring.points[i], ring.points[i - 1]) >= 60, name);
    const away = a => Math.abs(((a - 90) % 360 + 540) % 360 - 180); assert.ok(away(start) <= away(start + step * (slots - 1)) + 1, name + ': empieza por el extremo de arriba');
  }
});
test('lejos de los bordes el anillo crece y caben todas sin girar', () => {
  const count = Bubbles.IDS.length, ring = ringLayout(Bubbles.IDS, { x: 228, y: 228 }, { width: 456, height: 456 }); assert.ok(ring.full && !ring.spin); assert.equal(ring.points.length, count);
  const menu = floatingMenuBounds(defaultBar(display), display, 'tools'); assert.equal(menu.width, 320); assert.equal(menu.spin, null, 'las cinco de siempre caben en la esquina');
});
test('al girar, cada burbuja da la vuelta y reaparece por el otro extremo', () => {
  const total = 9, slots = 5; const seen = offset => Array.from({ length: total }, (_, i) => Bubbles.spinSlot(i, offset, total, slots)).map((v, i) => (v.seen > 0.99 ? i : -1)).filter(i => i >= 0);
  assert.deepEqual(seen(0), [0, 1, 2, 3, 4]); assert.deepEqual(seen(2), [2, 3, 4, 5, 6]); assert.deepEqual(seen(-1), [0, 1, 2, 3, 8]); assert.deepEqual(seen(total), seen(0));
  const half = Bubbles.spinSlot(0, 0.5, total, slots); assert.equal(half.s, -0.5); assert.equal(half.seen, 0.5);
  // Con una sola de más tampoco salta: siempre entra y sale desvaneciéndose.
  for (let offset = 0; offset < 6; offset += 0.05) for (let i = 0; i < 6; i++) { const a = Bubbles.spinSlot(i, offset, 6, 5), b = Bubbles.spinSlot(i, offset + 0.05, 6, 5); assert.ok(Math.abs(a.seen - b.seen) <= 0.051); if (Math.abs(a.s - b.s) > 1) assert.ok(a.seen < 0.06 && b.seen < 0.06); }
});
