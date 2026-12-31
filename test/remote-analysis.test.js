// Análisis del equipo remoto: reglas sin IA, resumen corto y sin datos personales, y soluciones acotadas.
const test = require('node:test');
const assert = require('node:assert/strict');
const { review, digest, validAction, readPlan, readAnalysis, average } = require('../src/remote-analysis');
const app = (name, ram, more = {}) => ({ name, n: 1, pid: 100, user: true, cpu: 1, ram, commit: ram, gpu: 0, vram: 0, io: 0, ...more });
const facts = { host: 'PC-SECRETO', user: 'Ana Pérez', email: 'ana@empresa.cl', os: 'Windows 11 Pro', cpuName: 'Intel i5', threads: 8, ramInstalled: 8192, ramSlots: 2, ramModules: [{}], gpus: ['Intel UHD'], disks: [{ media: 'SSD', health: 'Healthy', system: true }], volumes: [{ letter: 'C', free: 60000, size: 240000 }], startup: [{ name: 'Spotify', enabled: true, mine: true }, { name: 'Agente', enabled: true, mine: false }], uptimeDays: 12, powerPlan: 'balanced', pageFiles: ['C:\\pagefile.sys'] };
const sample = { cpu: 40, gpu: 10, disk: 95, paging: 900, vram: 0, ramTotal: 8000, ramFree: 400, commit: 13000, commitLimit: 14000, apps: [app('Photoshop.exe', 3200, { cpu: 20 }), app('chrome.exe', 1500), app('svchost.exe', 600, { user: false }), app('explorer.exe', 300), app('Spotify.exe', 400), app('msedgewebview2.exe', 900), app('OneDrive.exe', 700)] };

test('PC de 8 GB con Photoshop: RAM llena, qué cerrar y cómo ajustarlo, sin usar IA', () => {
  const { status, findings } = review(facts, [sample]);
  assert.equal(status, 'error');
  const ram = findings.find(item => /^Memoria al 95 %/.test(item.title)); assert.ok(ram); assert.match(ram.text, /Photoshop 3,1 GB/); assert.match(ram.text, /memoria al disco/);
  assert.deepEqual(ram.actions.map(action => action.args.programa), ['chrome.exe', 'Spotify.exe'], 'nunca Photoshop, Windows ni el Explorador');
  const heavy = findings.find(item => /poco para Photoshop/.test(item.title)); assert.match(heavy.text, /70 %/); assert.match(heavy.text, /ranura libre/); assert.equal(heavy.actions[0].name, 'priorizar');
  assert.ok(findings.some(item => /12 días/.test(item.title)));
});
test('un equipo sano no inventa problemas y un pico corto no cuenta', () => {
  const good = { ...sample, ramTotal: 16000, ramFree: 9000, commit: 9000, commitLimit: 24000, cpu: 10, disk: 5, paging: 1, apps: [app('chrome.exe', 900)] };
  const ok = { ...facts, ramInstalled: 16384, uptimeDays: 1 };
  assert.deepEqual(review(ok, [good]).findings, []); assert.equal(review(ok, [good]).status, 'ok');
  assert.equal(review(ok, [good, good, good, good, { ...good, cpu: 100 }]).status, 'ok'); assert.ok(average([good, { ...good, cpu: 100 }]).cpu === 55);
});
test('el resumen para la IA es corto y no lleva datos personales', () => {
  const text = digest(facts, [sample]); assert.ok(text.length < 1500, String(text.length));
  for (const secret of ['PC-SECRETO', 'Ana', 'empresa.cl']) assert.ok(!text.includes(secret)); assert.match(text, /Photoshop\.exe 3200,20,0/); assert.match(text, /svchost\.exe\*/);
});
test('la IA solo puede elegir acciones de la lista, válidas para este equipo', () => {
  const state = { apps: sample.apps, startup: facts.startup };
  const plan = readPlan('Claro:\n```json\n' + JSON.stringify({ pasos: [{ accion: 'cerrar', args: { programa: 'CHROME.exe', comando: 'format c:' }, motivo: 'Libera 1,5 GB' }, { accion: 'cerrar', args: { programa: 'chrome.exe' } }, { accion: 'cerrar', args: { programa: 'svchost.exe' } }, { accion: 'cerrar', args: { programa: 'explorer.exe' } }, { accion: 'forzar_cierre', args: { programa: 'chrome.exe' } }, { accion: 'ejecutar', args: {} }, { accion: 'constructor', args: {} }, { accion: 'desactivar_inicio', args: { nombre: 'Agente' } }, { accion: 'desactivar_inicio', args: { nombre: 'Spotify' } }] }) + '\n```', state);
  assert.deepEqual(plan.map(step => [step.name, step.args]), [['cerrar', { programa: 'chrome.exe' }], ['desactivar_inicio', { nombre: 'Spotify' }]]);
  assert.equal(validAction('cerrar', { programa: 'LumaCast.exe' }, { apps: [app('LumaCast.exe', 100)] }), null);
  assert.equal(validAction('reiniciar_servicio', { servicio: 'WinDefend' }, state), null); assert.equal(validAction('reparar', { id: 'network' }, state), null);
  assert.throws(() => readPlan('no sé', state), /no entregó/); assert.throws(() => readAnalysis('{}'), /no entregó/);
  assert.deepEqual(readAnalysis('{"resumen":"Falta RAM para el uso actual","causas":["a",3],"recomendaciones":["b"]}'), { summary: 'Falta RAM para el uso actual', causes: ['a'], tips: ['b'] });
});

test('lo que el diagnóstico le cuenta a la IA va sin correos, direcciones, rutas ni nombre del equipo', () => {
  const { scrub } = require('../src/remote'), os = require('node:os');
  const clean = scrub(`Red: ana@correo.cl en 10.1.2.3 abrió C:\\Users\\ana\\x.txt desde ${os.hostname()}`);
  assert.doesNotMatch(clean, /ana@|10\.1\.2\.3|Users/); assert.ok(!clean.includes(os.hostname())); assert.match(clean, /^Red:/);
});
