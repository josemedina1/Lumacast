const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const sap = require('../src/sap');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-sap-'));
const machine = extra => ({ sap: true, hosts: [{ host: 'SRV-PRUEBA', fixed: '', dns: ['10.0.0.5'], saved: true }], addons: [], ...extra });
const XML = '<leaf kind="single" name="LicenseServer" type="String"><value>otro:40000</value></leaf><leaf name="SLDAddress" type="String">\n <value>SRV-PRUEBA:40000</value></leaf>';
function tool({ codes, up = true, sapOpen = true, saved, open } = {}) {
  const folder = temp(), calls = [], notes = []; fs.mkdirSync(path.join(folder, 'SAP', 'SAP Business One', 'Conf'), { recursive: true }); fs.writeFileSync(path.join(folder, 'SAP', 'SAP Business One', 'Conf', 'b1-local-machine.xml'), XML);
  if (saved) fs.writeFileSync(path.join(folder, 'sap.json'), JSON.stringify(saved));
  const ps = async script => { calls.push(script); if (/results =/.test(script)) { const paths = [...script.match(/in @\((.*?)\)\)/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]); return { results: paths.map(p => ({ path: p, code: codes(p, script), ms: 5 })) }; } if (/Get-SmbClientConfiguration/.test(script)) return machine(); return { sap: sapOpen }; };
  const it = new sap.SapTool({ file: path.join(folder, 'sap.json'), ps, connect: async () => ({ ok: true }), notify: (...a) => notes.push(a), env: { LOCALAPPDATA: folder, ProgramFiles: folder }, probe: async () => typeof up === 'function' ? up() : up ? { open: true, ip: '10.0.0.5' } : { open: false, ip: '', reason: 'port' }, open: open || (async () => { throw new Error(); }) });
  return { it, calls, notes, folder };
}
test('rutas: acepta carpetas de red y rechaza lo que podría colarse en un comando', () => {
  assert.equal(sap.parseShare('\\\\srv\\b1_shr\\Anexos TSG\\').path, '\\\\srv\\b1_shr\\Anexos TSG');
  for (const bad of ['C:\\x', '\\\\srv', "\\\\srv';calc\\x", '\\\\srv\\a\\..\\b', '\\\\srv\\a\nb', '\\\\srv\\a|b', '']) assert.equal(sap.parseShare(bad), null, bad);
  assert.ok(sap.accessScript(["\\\\srv\\d'$(calc)"]).includes("'\\\\srv\\d''$(calc)'")); assert.equal(sap.serverFromConfig(XML), 'SRV-PRUEBA');
});
test('abre por IP y no por nombre: la causa es la clave guardada con otro nombre', async () => {
  const { it } = tool({ codes: p => p.includes('10.0.0.5') ? 0 : 1326 }); await it.scan(); const [problem] = it.state().problems;
  assert.equal(problem.id, 'cred-name'); assert.equal(problem.action, 'credential'); assert.equal(problem.host, 'SRV-PRUEBA');
});
test('una clave rechazada no se reintenta sola: bloquearía la cuenta', async () => {
  const { it, calls, notes } = tool({ codes: () => 1326 }); await it.tick(); const used = calls.length; assert.equal(notes.length, 1);
  for (let i = 0; i < 5; i++) await it.tick(); assert.equal(calls.length, used); assert.equal(it.history.filter(x => x.type === 'cut').length, 1);
});
test('un corte se reconecta solo y queda anotado', async () => {
  let fixed = false; const { it, notes } = tool({ codes: (p, script) => { if (/L\.N\]::WNetCancel/.test(script)) fixed = true; return fixed ? 0 : 64; } });
  it.folders = [{ path: it.paths[0], ok: true }]; await it.tick(); assert.equal(it.folders[0].ok, true); assert.deepEqual(it.history.map(x => x.type), ['fixed']); assert.equal(notes.length, 0);
});
test('sin red avisa una vez, solo con SAP abierto, y anota cuando vuelve', async () => {
  let on = false; const { it, notes, calls } = tool({ codes: () => 0, up: () => on ? { open: true, ip: '10.0.0.5' } : { open: false, reason: 'port' }, open: async () => {} });
  await it.tick(); await it.tick(); assert.equal(notes.length, 1); assert.ok(!calls.some(x => /results =/.test(x)), 'no abre carpetas de un servidor apagado'); on = true; await it.tick(); assert.deepEqual(it.history.map(x => x.type), ['cut', 'back']);
  const quiet = tool({ codes: () => 0, up: false, sapOpen: false }); await quiet.it.tick(); assert.equal(quiet.notes.length, 0);
});
test('diagnóstico: hosts distinto, claves prohibidas y complemento sin configurar', () => {
  const ids = sap.diagnose({ folders: [{ path: '\\\\SRV-PRUEBA\\b1_shr', host: 'SRV-PRUEBA', ok: true }], machine: machine({ savingBlocked: true, hosts: { host: 'SRV-PRUEBA', fixed: '10.0.0.9', dns: '10.0.0.5', saved: true }, addons: { name: 'Libros Legales', configured: false, writable: false } }) }).map(x => x.id);
  assert.deepEqual(ids, ['no-save', 'hosts', 'addon']);
  assert.deepEqual(sap.diagnose({ folders: [{ host: 'SRV-PRUEBA', ok: true }], machine: machine() }), []);
});
test('errores de SAP: mensajes reales en español e inglés', () => {
  for (const [text, id] of [['Libro de compras: La ruta especificada en parametrizaciones generales/Via acceso/Carpeta de anexo, no es valida.', 'anexo'], ['Debe configurar la conexión antes de utilizar el AddOn. El AddOn se desconectará.', 'addon-config'], ['Hay un problema con el certificado de seguridad del servidor porque no proviene de una autoridad', 'cert'], ['curl_easy_perform failed with error code: 6, message: Could not resolve hostname', 'dns'], ['There is no corresponding Microsoft ODBC Driver 64 bit for SQL Server being installed.', 'driver'], ['Se perdió la conexión a la base de datos; comuníquese', 'db'], ['Código de usuario o clave de acceso incorrectos', 'login']]) assert.equal(sap.explainError(text)?.id, id, text);
  assert.equal(sap.explainError('algo nuevo'), null);
});
test('registro UTF-16 del cliente: agrupa por causa con la última fecha', async () => {
  const folder = temp(), line = (time, level, text) => [time, 'Sys', level, 'E', 'Tec', text].join('\t'), day = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(folder, 'Client.b1logger.1.log.csv'), Buffer.concat([Buffer.from([255, 254]), Buffer.from(['TimeStamp\tComponent\t Severity', line(day + '  01:00:00.123456', 'Err  ', 'Could not resolve hostname'), line(day + '  02:00:00.123456', 'Err  ', 'Could not resolve hostname'), line(day + '  02:00:00.1', 'NoteLgAlw', 'Could not resolve hostname'), line(day + '  02:00:00.1', 'Err', 'raro')].join('\r\n'), 'utf16le')]));
  const report = await sap.clientErrors(folder); assert.equal(report.errors.length, 1); assert.equal(report.errors[0].count, 2); assert.equal(new Date(report.errors[0].last).getHours(), 2); assert.equal(report.unknown, 1);
});
test('la IA no recibe servidores, rutas, correos ni direcciones', () => {
  const clean = sap.cleanForAi('Error en \\\\SRV-PRUEBA\\b1_shr con ana@x.cl desde 10.1.2.3 (srv-prueba) https://srv:1/x', 'SRV-PRUEBA'); assert.ok(!/srv|ana@|10\.1/i.test(clean), clean);
  assert.throws(() => sap.readAiAnswer('nada')); assert.equal(sap.readAiAnswer('x {"causa":"c","pasos":["a"]}').steps.length, 1);
});
