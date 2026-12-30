const test = require('node:test'), assert = require('node:assert/strict'), { EventEmitter } = require('node:events');
const { CompactWindow, centered, EXPANDED, FULL } = require('../src/compact-window');
const area = { x: 0, y: 0, width: 1536, height: 816 };
function fake(bounds) {
  const win = new EventEmitter(); Object.assign(win, { bounds, min: false, resizable: true, isDestroyed: () => false, isMinimized: () => win.min, isMaximized: () => !!win.max, unmaximize: () => { win.max = false; }, isFullScreen: () => false,
    getBounds: () => ({ ...win.bounds }), setBounds: b => { win.bounds = { ...b }; }, setResizable: v => { win.resizable = v; }, setMaximizable() {}, setMinimumSize: (...m) => { win.minimum = m; } });
  return win;
}
test('se achica en Inicio, crece en otra pantalla y vuelve a su lugar', () => {
  const win = fake({ x: 228, y: 38, width: 1080, height: 740 }), compact = new CompactWindow({ win, areaOf: () => area });
  compact.set(240); const small = win.getBounds(); assert.deepEqual([small.width, small.height, win.resizable], [440, 240, false]); assert.equal(small.x, 548);
  win.bounds.x = 1090; win.bounds.y = 570; // la dejó en la esquina
  compact.set(0); assert.deepEqual([win.bounds.width, win.bounds.height, win.resizable], [EXPANDED.width, EXPANDED.height, true]); assert.ok(win.bounds.x + win.bounds.width <= area.width && win.bounds.y + win.bounds.height <= area.height);
  compact.set(240); assert.deepEqual([win.bounds.x, win.bounds.y], [1090, 570]);
  compact.set(0); compact.full(); assert.deepEqual([win.bounds.width, win.bounds.height], [FULL.width, FULL.height]); assert.deepEqual(win.minimum, [640, 420]);
});
test('minimizada no cambia hasta que se abre; maximizada vuelve a normal', () => {
  const win = fake({ x: 0, y: 0, width: 900, height: 640 }), compact = new CompactWindow({ win, areaOf: () => area });
  win.min = true; compact.set(240); assert.equal(win.bounds.width, 900); win.min = false; win.emit('restore'); assert.equal(win.bounds.width, 440);
  compact.set(0); win.max = true; compact.set(240); assert.equal(win.max, false);
});
test('nunca se sale de una pantalla pequeña', () => {
  assert.deepEqual(centered({ x: 100, y: 100, width: 440, height: 240 }, EXPANDED, { x: 0, y: 0, width: 800, height: 560 }), { x: 0, y: 0, width: 800, height: 560 });
});
