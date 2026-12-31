// Historial del TPM: datos con la forma real que entrega Windows (fallos 17 como «Información», 1040, 519 y 1041).
const test = require('node:test');
const assert = require('node:assert/strict');
const { readHistory, historyProblems, readiness, warning, HISTORY_SCRIPT } = require('../src/tpm-history');
const { diagnoseTpm } = require('../src/repairs');
const now = Date.parse('2026-12-30T19:00:00-03:00');
const at = (status, bad = []) => ({ hora: '2026-12-30T19:14:42-03:00', json: JSON.stringify({ Version: 2, HealthStatus: status, Required: ['TpmPresent', 'TpmMeetsMinimumVersion', 'TpmIsResponsive', 'EkCertIsAvailable'].map(Field => ({ Field, Value: !bad.includes(Field), DesiredValue: true })), Expected: [{ Field: 'PcrsMatchTcgLog', Value: true, DesiredValue: true }] }) });
const event = (id, hora, more = {}) => ({ id, hora, origen: 'TPM', nivel: 4, texto: '', ...more });
const raw = (more = {}) => ({ leido: '2026-12-30T19:00:00-03:00', eventos: [], atestacion: at('Attestable'), inicios: [], arranque_seguro: 1, bios: 'ABC18WW', bios_fecha: '2026-04-21', equipo: 'LENOVO LOQ', ...more });
const healthy = { ok: true, admin: true, present: true, ready: true, enabled: true, activated: true, restartPending: false, lockedOut: false, specVersion: '2.0, 0, 1.59', maintenanceTask: 'Ready', devices: [], events: [] };

test('equipo sano: sin problemas y cumple todo', () => {
  const history = readHistory(raw(), now); assert.deepEqual(historyProblems(history, now), []); assert.equal(warning(history, 0, now), null);
  assert.deepEqual(readiness(healthy, history, now).map(item => item.ok), [true, true, true, true, true]);
  assert.deepEqual(readiness(null, history, now).map(item => item.ok), [true, true, true, true, true], 'sin el servicio usa lo que verificó Windows');
  assert.equal(readiness(null, history, now)[4].text, 'ABC18WW · hace 8 meses');
});

test('fallos repetidos que Windows guarda como información: se muestran, se agrupan por día y llevan a la BIOS', () => {
  const history = readHistory(raw({ eventos: [event(17, '2026-12-16T09:32:25-03:00'), event(17, '2026-11-12T13:30:41-03:00'), event(17, '2026-11-12T11:38:06-03:00'), event(519, '2026-11-04T09:54:23-03:00')], inicios: ['2026-12-16T09:40:25-03:00'] }), now);
  assert.equal(history.failed.count, 3); assert.equal(history.timeline.length, 3); assert.equal(history.timeline[1].count, 2); assert.equal(history.timeline[0].restart, 8);
  const daily = readHistory(raw({ eventos: [event(1025, '2026-12-21T09:19:50-03:00'), event(1025, '2026-11-04T09:54:37-03:00'), event(519, '2026-11-04T09:54:23-03:00')] }), now); assert.deepEqual(daily.timeline.map(item => item.id), [1025, 519], 'el «quedó listo» de cada encendido no tapa los fallos');
  const [problem] = historyProblems(history, now); assert.equal(problem.id, 'repeated'); assert.equal(problem.bios, true); assert.match(problem.title, /3 veces/);
  assert.equal(readiness(healthy, history, now)[3].ok, false);
  assert.equal(historyProblems(history, now + 40 * 86400000).length, 0, 'un fallo viejo no molesta');
});

test('verificación fallida por certificado: se arregla preparando el TPM y luego con la BIOS', () => {
  const history = readHistory(raw({ atestacion: at('Cannot be attested', ['EkCertIsAvailable']), eventos: [event(1040, '2026-12-30T18:59:00-03:00')] }), now);
  const [problem] = historyProblems(history, now); assert.equal(problem.fix, 'prepare'); assert.match(problem.detail, /certificado del fabricante/);
  const result = diagnoseTpm(healthy, history); assert.equal(result.status, 'error'); assert.deepEqual(result.fixes, ['prepare']);
  assert.deepEqual(diagnoseTpm({ ...healthy, ready: false }, history).problems.map(item => item.id), ['not-ready'], 'no repite');
  const first = warning(history, 0, now); assert.equal(first.problem.id, 'attestation'); assert.equal(warning(history, first.time, now), null, 'avisa una vez');
});

test('arranque seguro apagado, datos incompletos y lectura fallida', () => {
  assert.deepEqual(diagnoseTpm(healthy, readHistory(raw({ arranque_seguro: 0 }), now)).problems.map(item => item.id), ['secure-boot']);
  assert.equal(readHistory({ error: 'x' }), null); assert.equal(readHistory(null), null); assert.deepEqual(historyProblems(null), []);
  const empty = readHistory({ leido: '2026-12-30T19:00:00-03:00', eventos: event(17, '2026-12-29T10:00:00-03:00') }, now); assert.equal(empty.timeline.length, 1, 'un solo evento llega sin lista');
  assert.deepEqual(readiness(null, empty, now).map(item => item.ok), [null, null, null, false, null]);
  assert.equal(readiness({ ...healthy, present: false }, empty, now)[0].ok, false);
});

test('la lectura no cambia nada en el equipo', () => { assert.doesNotMatch(HISTORY_SCRIPT, /\b(Set|New|Remove|Clear|Initialize|Start|Stop|Enable|Disable)-/); });
