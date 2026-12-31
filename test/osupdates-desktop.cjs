// Actualizaciones S.O con el servicio real en modo consola (otra tubería, sin instalarlo): solo
// BUSCA actualizaciones; no descarga ni instala nada en el equipo.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..');
const exe = path.join(root, 'vendor', 'updates-service', 'LumaCastUpdatesService.exe');

(async () => {
  if (process.platform !== 'win32') { console.log('OK (solo Windows)'); return; }
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-osu-'));
  await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  const pipe = 'LumaCastUpdatesTest' + process.pid;
  const service = spawn(exe, ['--console', '--pipe', pipe, '--state', path.join(temp, 'state.json')], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  let app;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_UPDATES_PIPE: pipe } });
    const page = await app.firstWindow(); page.setDefaultTimeout(20000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('#choose-send:enabled');
    // Desde Inicio y desde el menú ☰.
    await page.click('#home-fixall'); await page.click('#home-osupdates'); await page.waitForSelector('#osupdates:visible');
    await page.waitForFunction(() => /^(Busca las actualizaciones de Windows|Reinicio pendiente)$/.test(document.getElementById('osu-headline').textContent));
    assert.equal(await page.isVisible('#osu-setup'), false, 'Servicio listo: sin aviso de activar');
    assert.match(await page.textContent('#osu-windows'), /Windows/);
    assert.notEqual(await page.textContent('#osu-next'), '—');
    await page.click('#osu-search');
    // Con un reinicio pendiente en el equipo, el título dice eso en vez del resultado.
    await page.waitForFunction(() => /disponible|al día|Reinicio pendiente/.test(document.getElementById('osu-headline').textContent) && document.getElementById('osu-last-check').textContent !== 'Nunca', null, { timeout: 180000 });
    const shown = await page.$$eval('.osu-item', items => items.length);
    const headline = await page.textContent('#osu-headline');
    assert.notEqual(await page.textContent('#osu-last-check'), 'Nunca');
    // Las opcionales (controladores) se eligen con casillas; las normales no.
    assert.equal(await page.$$eval('#osu-list-normal input', items => items.length), 0);
    assert.equal(await page.$$eval('#osu-list-optional .osu-item', items => items.length), await page.$$eval('#osu-list-optional input', items => items.length));
    await page.screenshot({ path: path.join(root, 'artifacts', 'actualizaciones-so.png') });
    await page.click('#osu-back'); await page.waitForSelector('#fixall:visible');
    await page.click('#nav-toggle'); await page.click('[data-go="home-osupdates"]'); await page.waitForSelector('#osupdates:visible');
    assert.deepEqual(errors, []);
    console.log(`OK Actualizaciones S.O: servicio en consola, búsqueda real de Windows Update («${headline}», ${shown} en la lista), opcionales con casillas, Volver y menú ☰.`);
  } finally {
    await app?.close().catch(() => {});
    service.stdin.write('\n'); setTimeout(() => service.kill(), 1000);
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
