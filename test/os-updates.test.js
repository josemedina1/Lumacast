const test = require('node:test');
const assert = require('node:assert/strict');
const osUpdates = require('../src/os-updates');

test('compara versiones del servicio y detecta uno antiguo', () => {
  assert.equal(osUpdates.compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(osUpdates.compareVersions('0.9.9', '1.0.0'), -1);
  assert.equal(osUpdates.compareVersions('1.2.0', '1.10.0'), -1);
  assert.equal(osUpdates.outdated({ installed: true, version: '0.9.0.0' }), true);
  assert.equal(osUpdates.outdated({ installed: true, version: osUpdates.SERVICE_VERSION + '.0' }), false);
  assert.equal(osUpdates.outdated({ installed: false, version: '' }), false);
});

// La versión que lee el estado (FileVersion del .exe) debe ser la del servicio: si no, LumaCast
// pide «Actualizar servicio» para siempre aunque ya esté actualizado.
test('la versión de archivo de los servicios coincide con su versión', () => {
  const fs = require('node:fs'), path = require('node:path');
  for (const [file, expected] of [['native/updates-service/LumaCastUpdatesService.cs', osUpdates.SERVICE_VERSION], ['native/vpn-service/LumaCastVpnService.cs', require('../src/vpn').SERVICE_VERSION]]) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const fileVersion = source.match(/AssemblyFileVersion\("([\d.]+)"\)/)[1], version = source.match(/const string Version = "([\d.]+)"/)[1];
    assert.equal(fileVersion, version + '.0', file);
    assert.equal(version, expected, file);
  }
});

test('agrupa normales, opcionales y nuevas versiones', () => {
  const result = osUpdates.summarize({ updates: [
    { id: 'a', kind: 'normal', state: 'available' }, { id: 'b', kind: 'optional', state: 'installed' },
    { id: 'c', kind: 'version', state: 'available' }, { id: 'd', kind: 'normal', state: 'reboot' }
  ] });
  assert.deepEqual([result.groups.normal.length, result.groups.optional.length, result.groups.version.length], [2, 1, 1]);
  assert.deepEqual([result.total, result.pending, result.installed], [4, 2, 2]);
  assert.equal(osUpdates.summarize(null).total, 0);
});

test('runSetup lee la última línea JSON y no acepta acciones desconocidas', async () => {
  const exec = (file, args, options, done) => done(null, 'aviso\n{"ok":true,"installed":true,"version":"1.0.0.0"}\n');
  assert.deepEqual(await osUpdates.runSetup('status', { script: 'x.ps1', exec }), { ok: true, installed: true, version: '1.0.0.0' });
  const broken = (file, args, options, done) => done(new Error('x'), '');
  assert.equal((await osUpdates.runSetup('install', { script: 'x.ps1', exec: broken })).ok, false);
  assert.throws(() => osUpdates.runSetup('borrar', { script: 'x.ps1' }));
});
