// Flujo de actualización en la app real contra un servidor local que imita la API de GitHub.
// No ejecuta el instalador (LUMACAST_UPDATE_DRY_RUN=1). Requiere dist/LumaCast-*-Instalador.exe.
const { _electron: electron } = require('playwright-core');
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');

(async () => {
  const installer = fs.readdirSync(path.join(root, 'dist')).filter(name => /^LumaCast-.*-Instalador\.exe$/.test(name)).map(name => path.join(root, 'dist', name))[0];
  if (!installer) throw new Error('Genera primero un instalador con npm run dist.');
  const bytes = fs.readFileSync(installer);
  let downloads = 0, apiCalls = 0;
  const server = http.createServer((request, response) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    // Manifiesto latest.json, como lo publica el flujo de GitHub Actions.
    if (request.url === '/latest.json') {
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify({ version: '0.99.0', name: 'LumaCast-0.99.0-Instalador.exe', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), notes: 'Prueba local de actualización.' }));
    }
    if (request.url === '/latest') {
      apiCalls++;
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify({ tag_name: 'v0.99.0', draft: false, prerelease: false, body: 'Prueba local de actualización.', assets: [{ name: 'LumaCast-0.99.0-Instalador.exe', size: bytes.length, digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), browser_download_url: base + '/download/LumaCast-0.99.0-Instalador.exe' }] }));
    }
    if (request.url === '/download/v0.99.0/LumaCast-0.99.0-Instalador.exe' || request.url === '/download/LumaCast-0.99.0-Instalador.exe') { downloads++; response.setHeader('Content-Length', bytes.length); return response.end(bytes); }
    response.statusCode = 404; response.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumacast-update-'));
  let app;
  try {
    await fsp.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_UPDATE_API: base + '/latest', LUMACAST_UPDATE_MANIFEST: base + '/latest.json', LUMACAST_UPDATE_PREFIX: base + '/download/', LUMACAST_UPDATE_DRY_RUN: '1' } });
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    await page.waitForSelector('#choose-send:enabled');
    // Consulta discreta al iniciar: el botón anuncia la versión, sin abrir nada ni descargar.
    await page.waitForFunction(() => document.getElementById('settings-button').classList.contains('has-update'));
    await page.click('#settings-button');
    assert.equal(await page.textContent('#menu-update-hint'), 'Nueva versión 0.99.0 disponible');
    await page.waitForTimeout(250); await page.screenshot({ path: path.join(root, 'artifacts', 'menu-actualizacion.png') });
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.getElementById('update-dialog').open), false);
    assert.equal(downloads, 0);
    // El modal pide confirmación; «Ahora no» no descarga.
    await page.click('#settings-button'); await page.click('#menu-update');
    await page.waitForSelector('#update-confirm:visible');
    assert.match(await page.textContent('#update-title'), /¿Actualizar a LumaCast 0\.99\.0\?/);
    await page.screenshot({ path: path.join(root, 'artifacts', 'update-modal.png') });
    await page.click('#update-cancel');
    assert.equal(await page.evaluate(() => document.getElementById('update-dialog').open), false);
    assert.equal(downloads, 0, 'Cancelar no debe descargar');
    // Confirmar descarga, verifica e inicia la instalación sin más clics.
    await page.click('#settings-button'); await page.click('#menu-update');
    await page.click('#update-confirm');
    assert.equal(await page.isVisible('#update-cancel'), false, 'Durante la instalación no se puede cerrar el modal');
    await page.waitForFunction(() => /Instalando LumaCast 0\.99\.0/.test(document.getElementById('update-title').textContent), null, { timeout: 60000 });
    await page.screenshot({ path: path.join(root, 'artifacts', 'update-installing.png') });
    assert.equal(downloads, 1);
    assert.equal(apiCalls, 0, 'Con latest.json no se usa la API limitada de GitHub');
    const file = path.join(os.tmpdir(), 'LumaCast-actualizacion', 'LumaCast-0.99.0-Instalador.exe');
    assert.equal(fs.statSync(file).size, bytes.length);
    console.log('OK actualización: aviso al iniciar en el menú Configuración, modal de confirmación, cancelar sin descarga, manifiesto latest.json sin consultas a la API, descarga verificada e instalación silenciosa preparada (/S --updated --force-run).');
  } finally {
    await app?.close().catch(() => {});
    server.close();
    await fsp.rm(temp, { recursive: true, force: true });
    await fsp.rm(path.join(os.tmpdir(), 'LumaCast-actualizacion'), { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
