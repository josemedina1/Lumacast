const test = require('node:test'), assert = require('node:assert/strict');
const { match, parseLayout } = require('../src/screen-source');
test('elige la pantalla correcta aunque Windows no la identifique', () => {
  const layout = parseLayout('\\\\.\\DISPLAY1|0|0\r\n\\\\.\\DISPLAY6|1920|0\r\n'); assert.deepEqual(layout[1], { device: 6, x: 1920, y: 0 });
  const places = [{ id: 10, x: 0, y: 0 }, { id: 20, x: 1920, y: 0 }], blank = [{ id: 'screen:0:0', display_id: '' }, { id: 'screen:5:0', display_id: '' }];
  assert.equal(match(blank, 10, places, layout).id, 'screen:0:0'); assert.equal(match(blank, 20, places, layout).id, 'screen:5:0');
  assert.equal(match([{ id: 'screen:0:0', display_id: '20' }, { id: 'screen:1:0', display_id: '10' }], 20, places, []).id, 'screen:0:0');
  assert.equal(match([blank[0]], 10, places, []).id, 'screen:0:0');
  assert.equal(match(blank, 20, places, []), null, 'sin datos no adivina: podría mostrar otra pantalla');
  assert.equal(match(blank, 20, places, [layout[0]]), null);
});
