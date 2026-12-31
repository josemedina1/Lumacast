// Arregla todo y TPM con el servicio real en modo consola (otra tubería, sin instalarlo). Solo
// muestra las pantallas y lee el TPM: no ejecuta reparaciones ni toca Office ni Windows Hello.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..');
const exe = path.join(root, 'vendor', 'updates-service', 'LumaCastUpdatesService.exe');

(async () => {
  if (process.platform !== 'win32') { console.log('OK (solo Windows)'); return; }
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-fix-'));
  await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  const pipe = 'LumaCastRepairsTest' + process.pid;
  const service = spawn(exe, ['--console', '--pipe', pipe, '--state', path.join(temp, 'state.json')], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  const ago = (days, minutes = 0) => new Date(Date.now() - days * 86400000 + minutes * 60000).toISOString();
  const mock = { leido: ago(0), arranque_seguro: 1, bios: 'ABC18WW', bios_fecha: '2026-04-21', equipo: 'LENOVO LOQ', inicios: [ago(14, 9)], eventos: [14, 27, 28, 33].map(days => ({ id: 17, hora: ago(days), nivel: 4 })).concat({ id: 519, hora: ago(55), nivel: 4 }, { id: 1025, hora: ago(54.9), nivel: 4 }), atestacion: { hora: ago(0), json: JSON.stringify({ HealthStatus: 'Attestable', Required: [{ Field: 'TpmPresent', Value: true, DesiredValue: true }] }) } };
  let app;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_UPDATES_PIPE: pipe, LUMACAST_TPM_MOCK: JSON.stringify(mock), LUMACAST_BIOS_MOCK: JSON.stringify({ fabricante: 'LENOVO', familia: 'LOQ 15', modelo: 'X', version: 'ABC18WW', fecha: '2026-04-21', enchufado: true, bateria: 90, firmware: [] }) } });
    const page = await app.firstWindow(); page.setDefaultTimeout(20000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('#choose-send:enabled');
    await fs.mkdir(path.join(root, 'artifacts'), { recursive: true });
    await page.screenshot({ path: path.join(root, 'artifacts', 'inicio-herramientas.png') });
    // Arregla todo
    await page.click('#home-fixall'); await page.waitForSelector('#fixall:visible');
    await page.waitForFunction(() => document.querySelectorAll('#fix-list .fix-item').length === 7);
    assert.equal(await page.isVisible('#fix-setup'), false, 'servicio listo');
    // Los submódulos arriba; las reparaciones, plegadas al final.
    assert.equal((await page.$$('#fix-modules .tool')).length, 5); assert.equal(await page.isVisible('#fix-all'), false); await page.screenshot({ path: path.join(root, 'artifacts', 'arregla-todo-cerrado.png') });
    await page.click('#fix-advanced>summary'); await page.waitForSelector('#fix-all:visible');
    assert.equal(await page.isEnabled('#fix-all'), true);
    assert.equal(await page.isEnabled('#fix-selected'), false);
    await page.check('[data-repair="printer"] input');
    assert.equal(await page.isEnabled('#fix-selected'), true, 'al marcar una se puede reparar solo esa');
    await page.screenshot({ path: path.join(root, 'artifacts', 'arregla-todo.png') });
    await page.click('#page-help'); await page.waitForSelector('#page-help-dialog[open]');
    assert.match(await page.textContent('#page-help-body'), /punto de restauración/);
    await page.click('#page-help-close');
    // TPM: se revisa al abrir (en consola, sin permisos de administrador, Windows no lo muestra).
    await page.click('#nav-toggle'); await page.click('[data-go="home-tpm"]'); await page.waitForSelector('#tpm:visible');
    await page.waitForFunction(() => document.getElementById('tpm-last-check').textContent !== '—' && !document.getElementById('tpm-scan').disabled, null, { timeout: 90000 });
    const headline = await page.textContent('#tpm-headline');
    assert.ok(headline && headline !== 'Revisando…');
    assert.equal(await page.isVisible('#tpm-office'), true); assert.equal(await page.isVisible('#tpm-hello'), true);
    // Historial, requisitos y BIOS (con datos de ejemplo y sin instalar nada).
    assert.equal((await page.$$('#tpm-timeline li')).length, 6); assert.match(await page.textContent('#tpm-timeline'), /se reinició 9 min después/); assert.equal((await page.$$('#tpm-ready [data-ok=false]')).length, 1); assert.match(await page.textContent('#tpm-problems'), /falló 4 veces/);
    await page.screenshot({ path: path.join(root, 'artifacts', 'tpm.png') });
    await page.click('#tpm-bios'); await page.waitForFunction(() => /Vantage/.test(document.getElementById('tpm-bios').textContent)); await page.locator('#tpm-timeline').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(root, 'artifacts', 'tpm-historial.png') }); await page.click('#tpm-bios'); await page.waitForFunction(() => /Simulado/.test(document.getElementById('tpm-bios-text').textContent));
    await page.click('#tpm-back'); await page.waitForSelector('#fixall:visible'); await page.click('#fix-back'); await page.waitForSelector('#home:visible');
    assert.deepEqual(errors, []);
    console.log(`OK Arregla todo (7 reparaciones con casillas, Arreglar todo, ayuda) y TPM (revisión por el servicio: «${headline}», Office y Windows Hello), Volver y menú ☰.`);
  } finally {
    await app?.close().catch(() => {}); service.kill();
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
