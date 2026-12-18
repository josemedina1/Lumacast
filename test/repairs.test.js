const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const repairs = require('../src/repairs');

const healthy = { present: true, ready: true, enabled: true, activated: true, owned: true, restartPending: false, lockedOut: false, autoProvisioning: 'Enabled', manufacturer: 'INTC', specVersion: '2.0, 0, 1.59', devices: [{ name: 'Módulo de plataforma segura 2.0', status: 'OK', problem: 0 }], maintenanceTask: 'Ready', policyManaged: false, events: [], bitlocker: 'On' };

test('solo reparaciones del catálogo, sin repetir', () => {
  assert.deepEqual(repairs.validRepairs(['network', 'network', 'rm -rf', 'printer']), ['network', 'printer']);
  assert.deepEqual(repairs.validRepairs('network'), []);
  assert.ok(repairs.REPAIRS.every(item => item.title && item.text && item.time));
});

test('TPM sano: sin problemas ni arreglos', () => {
  const result = repairs.diagnoseTpm(healthy);
  assert.equal(result.status, 'ok'); assert.deepEqual(result.problems, []); assert.deepEqual(result.fixes, []);
  assert.match(result.name, /INTC · TPM 2\.0/);
});

test('TPM sin preparar o con la tarea apagada: se arregla con «prepare»', () => {
  const result = repairs.diagnoseTpm({ ...healthy, ready: false, maintenanceTask: 'Disabled' });
  assert.equal(result.status, 'error');
  assert.deepEqual(result.problems.map(problem => problem.id), ['not-ready', 'task']);
  assert.deepEqual(result.fixes, ['prepare']);
});

test('sin TPM o desactivado: pasos de BIOS y aviso de BitLocker, sin arreglo automático', () => {
  const absent = repairs.diagnoseTpm({ ...healthy, present: false, ready: false });
  assert.equal(absent.problems[0].id, 'absent'); assert.deepEqual(absent.fixes, []);
  assert.ok(absent.problems[0].steps.some(step => /BitLocker/.test(step)));
  const off = repairs.diagnoseTpm({ ...healthy, enabled: false, ready: false });
  assert.deepEqual(off.problems.map(problem => problem.id), ['disabled'], 'no ofrece preparar si está apagado en la BIOS');
});

test('reinicio pendiente, bloqueo, dispositivo con error y TPM 1.2', () => {
  assert.deepEqual(repairs.diagnoseTpm({ ...healthy, ready: false, restartPending: true }).problems.map(p => p.id), ['restart']);
  assert.deepEqual(repairs.diagnoseTpm({ ...healthy, lockedOut: true, lockoutCount: 32, lockoutMax: 32 }).problems.map(p => p.id), ['lockout']);
  const device = repairs.diagnoseTpm({ ...healthy, devices: [{ name: 'Trusted Platform Module 2.0', status: 'Error', problem: 10 }] });
  assert.deepEqual(device.fixes, ['device']);
  assert.deepEqual(repairs.diagnoseTpm({ ...healthy, specVersion: '1.2, 2, 3' }).problems.map(p => p.id), ['tpm12']);
  assert.equal(repairs.diagnoseTpm(null).status, 'unknown');
});

test('preparación automática apagada: solo aviso; sin permisos: desconocido', () => {
  assert.equal(repairs.diagnoseTpm({ ...healthy, autoProvisioning: 'Disabled' }).status, 'ok');
  assert.equal(repairs.diagnoseTpm({ ...healthy, admin: false }).status, 'unknown');
});

test('Office: pide cerrar las apps y renombra la carpeta del inicio de sesión', () => {
  const list = '"OUTLOOK.EXE","123","Console","1","200,000 K"\r\n"explorer.exe","9","Console","1","1 K"\r\n"OneDrive.exe","5","Console","1","1 K"';
  assert.deepEqual(repairs.openOfficeApps(list), ['OUTLOOK.EXE']);
  const env = { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' };
  const renamed = [];
  const fsApi = { existsSync: () => true, renameSync: (from, to) => renamed.push([from, to]) };
  const result = repairs.resetOfficeSignIn({ env, fsApi, now: new Date('2026-12-18T10:20:30Z') });
  assert.equal(result.changed, true);
  assert.equal(renamed[0][0], path.join(env.LOCALAPPDATA, 'Packages', 'Microsoft.AAD.BrokerPlugin_cw5n1h2txyewy'));
  assert.match(renamed[0][1], /BrokerPlugin_cw5n1h2txyewy\.lumacast-20261218102030$/);
  assert.equal(repairs.resetOfficeSignIn({ env, fsApi: { existsSync: () => false } }).changed, false);
});
