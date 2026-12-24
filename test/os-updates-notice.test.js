const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { OsUpdatesNotice, TEXT, CHECK_EVERY, RETRY_AFTER, REPEAT_EVERY } = require('../src/os-updates-notice');
const osUpdates = require('../src/os-updates');

function setup(answers) {
  const state = { now: 1000, checks: 0, shown: [], ready: true };
  const notice = new OsUpdatesNotice({ now: () => state.now, check: async () => { state.checks++; const next = answers.length > 1 ? answers.shift() : answers[0]; if (next instanceof Error) throw next; return next; }, show: text => { if (state.ready) state.shown.push(text); return state.ready; } });
  return { state, notice };
}
test('avisa con actualizaciones pendientes y repite cada 4 horas', async () => {
  const { state, notice } = setup([2]);
  await notice.tick(); assert.deepEqual(state.shown, [TEXT]); assert.equal(TEXT, 'Tienes actualizaciones pendientes');
  state.now += REPEAT_EVERY - 1; await notice.tick(); assert.equal(state.shown.length, 1);
  state.now += 1; await notice.tick(); assert.equal(state.shown.length, 2);
  assert.equal(state.checks, 1, 'una sola consulta al día');
  state.now += CHECK_EVERY; await notice.tick(); assert.equal(state.checks, 2);
});
test('sin pendientes no dice nada; con la barra ocupada espera', async () => {
  const none = setup([0]); await none.notice.tick(); assert.equal(none.state.shown.length, 0);
  const busy = setup([1]); busy.state.ready = false; await busy.notice.tick(); assert.equal(busy.state.shown.length, 0);
  busy.state.ready = true; busy.state.now += 30000; await busy.notice.tick(); assert.equal(busy.state.shown.length, 1);
});
test('tras instalar vuelve a contar y calla; sin internet reintenta en una hora', async () => {
  const { state, notice } = setup([3, 0]); await notice.tick(); notice.recheck(); state.now += REPEAT_EVERY; await notice.tick();
  assert.equal(state.checks, 2); assert.equal(state.shown.length, 1);
  const off = setup([new Error('sin red'), 1]); await off.notice.tick(); assert.equal(off.state.shown.length, 0);
  off.state.now += RETRY_AFTER; await off.notice.tick(); assert.equal(off.state.shown.length, 1);
});
test('la consulta solo lee y entiende la respuesta', async () => {
  const raw = fs.readFileSync(path.join(__dirname, '..', 'src', 'native', 'os-updates-check.ps1'));
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.doesNotMatch(raw.toString(), /CreateUpdateDownloader|CreateUpdateInstaller|Set-Service|Set-ItemProperty|Remove-Item/);
  const run = out => osUpdates.countPending({ script: 'x.ps1', exec: (f, a, o, done) => done(null, out) });
  assert.equal(await run('{"ok":true,"pending":3}\r\n'), 3);
  await assert.rejects(run('{"ok":false,"pending":0,"error":"sin red"}'), /sin red/); await assert.rejects(run(''), /consultar/);
});
