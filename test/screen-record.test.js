const test = require('node:test'), assert = require('node:assert/strict'), Module = require('node:module');
const load = Module._load; Module._load = (id, ...rest) => (id === 'electron' ? {} : load(id, ...rest)); const { fileName, checkArea, NAME } = require('../src/screen-record'); Module._load = load;
test('nombres de grabación: válidos para Windows y sin rutas', () => {
  const name = fileName('mp4', new Date(2026, 11, 30, 9, 5, 7)); assert.equal(name, 'Grabación 2026-12-30 09.05.07.mp4'); assert.match(name, NAME);
  for (const bad of ['..\\' + name, name + '.exe', 'otro.mp4', '']) assert.doesNotMatch(bad, NAME);
});
test('la zona debe caber en la pantalla', () => {
  assert.deepEqual(checkArea({ x: 0.1, y: 0, w: 0.5, h: 1, z: 3 }), { x: 0.1, y: 0, w: 0.5, h: 1 });
  for (const bad of [null, { x: 0, y: 0, w: 0, h: 1 }, { x: 0.6, y: 0, w: 0.5, h: 1 }, { x: 'a', y: 0, w: 1, h: 1 }]) assert.throws(() => checkArea(bad), /zona/);
});
