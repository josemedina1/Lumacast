const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Features, IDS, EXTRAS, BUBBLES } = require('../src/features');
const { MENU_SETS, FloatingWidget, widgetBounds, DOCK_WIDTH } = require('../src/floating-widget');
const temp = t => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-func-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return path.join(dir, 'features.json'); };

test('por defecto se ve todo; «Solo transmitir» se guarda y se recuerda', t => {
  const file = temp(t), all = new Features({ file });
  assert.equal(all.state().restricted, false); assert.deepEqual(all.hiddenBubbles(), []);
  const saved = all.save({ shown: ['cast', 'inventada'] });
  assert.equal(saved.castOnly, true); assert.deepEqual(saved.shown, ['cast']);
  const again = new Features({ file });
  assert.equal(again.allows('cast'), true); assert.equal(again.allows('ai'), false);
  assert.equal(again.allowsCommand('transmit'), true); assert.equal(again.allowsCommand('stop'), true); assert.equal(again.allowsCommand('vpn-disconnect'), true); assert.equal(again.allowsCommand('vpn-connect'), false);
  assert.deepEqual(again.hiddenBubbles().sort(), Object.keys(BUBBLES).filter(id => id !== 'tool-cast').sort());
  assert.throws(() => again.save({ shown: [] }), /al menos una/);
  assert.equal(again.save({ shown: IDS }).restricted, false);
});
test('avatar y barra flotante se ocultan aparte y no cambian «Solo transmitir»', t => {
  const file = temp(t), features = new Features({ file });
  assert.equal(features.save({ shown: ['cast', 'avatar', 'widget'] }).castOnly, true); assert.equal(features.allows('widget'), true);
  assert.equal(features.save({ shown: ['cast'] }).castOnly, true); assert.equal(new Features({ file }).allows('widget'), false); assert.equal(new Features({ file }).allows('avatar'), false);
  assert.throws(() => features.save({ shown: ['avatar', 'widget'] }), /al menos una/);
  const only = features.save({ shown: IDS.filter(id => id !== 'avatar') }); assert.equal(only.castOnly, false); assert.equal(only.restricted, true);
  // Equipos configurados con la versión anterior conservan avatar y barra.
  fs.writeFileSync(file, '{"shown":["cast"],"pin":null}'); const old = new Features({ file });
  assert.deepEqual(old.state().shown, ['cast', ...EXTRAS]); assert.equal(old.state().castOnly, true);
});
test('un archivo dañado no deja la app sin funciones', t => {
  const file = temp(t); fs.writeFileSync(file, '{"shown":["nada"],"pin":{"salt":"x"}}');
  const state = new Features({ file }).state(); assert.equal(state.restricted, false); assert.equal(state.hasPin, false);
});
test('el PIN protege el panel, no se guarda a la vista y frena los intentos', t => {
  const file = temp(t); let now = 1000; const features = new Features({ file, now: () => now });
  assert.throws(() => features.save({ shown: ['cast'], pin: '12' }), /entre 4 y 8/);
  features.save({ shown: ['cast'], pin: '48213' });
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /48213/);
  const other = new Features({ file, now: () => now });
  assert.throws(() => other.save({ shown: IDS }), /PIN/);
  for (let i = 0; i < 5; i++) assert.throws(() => other.unlock('0000'), /incorrecto/);
  assert.throws(() => other.unlock('48213'), /Espera 30/);
  now += 30001; assert.equal(other.unlock('48213').needsPin, false);
  assert.equal(other.save({ shown: ['cast', 'vpn'] }).hasPin, true); assert.equal(other.needsPin, true, 'se vuelve a bloquear');
  other.unlock('48213'); now += 11 * 60000; assert.throws(() => other.save({ shown: IDS }), /PIN/);
  other.unlock('48213'); assert.equal(other.save({ shown: IDS, pin: null }).hasPin, false);
});
test('la barra flotante no deja huecos por las burbujas ocultas', t => {
  const widget = { visible: false }, hide = ids => FloatingWidget.prototype.setHiddenTools.call(widget, ids); t.after(() => hide([]));
  const display = { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  hide(Object.keys(BUBBLES).filter(id => id !== 'tool-cast'));
  const ring = set => widgetBounds(display, true, { x: 900, y: 500 }, false, set).ring.map(p => p.id);
  assert.deepEqual(ring('tools'), ['tool-home', 'tool-cast']); assert.deepEqual(ring('settings'), ['tool-menu']);
  assert.ok(widgetBounds(display, false, { x: 500, y: 0 }, true).width < DOCK_WIDTH);
  hide([]); assert.deepEqual(ring('tools').sort(), [...MENU_SETS.tools].sort());
});
