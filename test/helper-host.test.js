const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { HelperHost, validTarget } = require('../src/helper-host');
const { NetworkMonitor } = require('../src/widget-services');

function fakeSpawn(log) {
  return () => {
    const child = new EventEmitter();
    child.pid = 0; child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
    child.stdin = Object.assign(new EventEmitter(), { write: text => log.push(text.trim()), end: () => {} });
    child.kill = () => log.push('kill');
    log.child = child; return child;
  };
}

test('un solo proceso para red y fondo; se cierra cuando nadie lo usa', { skip: process.platform !== 'win32' }, async () => {
  const log = []; let spawns = 0; const spawn = fakeSpawn(log);
  const host = new HelperHost({ spawnProcess: (...args) => { spawns++; return spawn(...args); }, idleMs: 20 });
  const samples = [];
  host.startNetwork('10.0.0.5', sample => samples.push(sample));
  log.child.stdout.emit('data', 'R\n');
  assert.deepEqual([...log], ['net on 10.0.0.5']);
  const pending = host.sample({ x: 1, y: 2, width: 30, height: 40 });
  log.child.stdout.emit('data', 'N {"kind":"wifi","rx":1,"tx":2,"at":5}\nB 0.5000 0.1000\n');
  assert.deepEqual(await pending, { mean: 0.5, spread: 0.1 });
  assert.equal(samples[0].kind, 'wifi');
  assert.equal(spawns, 1, 'red y fondo comparten proceso');
  host.stopNetwork(); host.releaseBackdrop();
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.ok(log.includes('net off') && log.includes('kill'), 'se cierra sin uso');
});

test('destino de latencia validado y monitor de red sobre el ayudante', () => {
  assert.equal(validTarget('192.168.1.20'), '192.168.1.20');
  assert.equal(validTarget('x; rm -rf'), '');
  const calls = [];
  const host = { startNetwork: (target, onSample) => { calls.push(['start', target]); onSample({ kind: 'ethernet', rx: 0, tx: 0, at: 1000 }); onSample({ kind: 'ethernet', rx: 2e6, tx: 1e6, at: 2000 }); }, stopNetwork: () => calls.push(['stop']) };
  const updates = [];
  const monitor = new NetworkMonitor(update => updates.push(update), host);
  if (process.platform !== 'win32') return;
  monitor.start('pc-receptor'); monitor.start('pc-receptor'); monitor.stop(); monitor.stop();
  assert.deepEqual(calls, [['start', 'pc-receptor'], ['stop']]);
  assert.equal(updates[1].down, 2);
});

test('juegos a pantalla completa: avisa a todos, se repite al nuevo y se cierra sin uso', { skip: process.platform !== 'win32' }, async () => {
  const { coversDisplay } = require('../src/helper-host');
  const log = [], host = new HelperHost({ spawnProcess: fakeSpawn(log), idleMs: 20 }), a = [], b = [];
  const first = change => a.push(change), second = change => b.push(change);
  host.watchFullscreen(first);
  log.child.stdout.emit('data', 'R\n');
  assert.deepEqual([...log], ['fs on ' + process.pid]);
  log.child.stdout.emit('data', 'F 0\nF 1 0 0 1920 1080\n');
  assert.deepEqual(a, [{ mode: 0, rect: null }, { mode: 1, rect: { x: 0, y: 0, width: 1920, height: 1080 } }]);
  host.watchFullscreen(second);
  assert.equal(b[0].mode, 1, 'el segundo recibe el estado actual');
  host.unwatchFullscreen(first); assert.ok(!log.includes('fs off'));
  host.unwatchFullscreen(second); assert.ok(log.includes('fs off'));
  await new Promise(resolve => setTimeout(resolve, 60)); assert.ok(log.includes('kill'));
  const screen = { getDisplayMatching: rect => ({ id: rect.x < 1920 ? 1 : 2 }) };
  assert.equal(coversDisplay(a[1], { x: 10 }, screen), true);
  assert.equal(coversDisplay(a[1], { x: 2000 }, screen), false, 'juego en otra pantalla: la barra sigue');
  assert.equal(coversDisplay({ mode: 2, rect: null }, { x: 2000 }, screen), true, 'exclusivo: siempre se aparta');
  assert.equal(coversDisplay({ mode: 0, rect: null }, { x: 10 }, screen), false);
});
