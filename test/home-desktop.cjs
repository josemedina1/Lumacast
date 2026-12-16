// Menú principal: pingüino de lava animado y accesos directos a las herramientas.
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..');

(async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumacast-home-'));
  let app;
  try {
    await fsp.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await page.waitForSelector('#choose-send:enabled');

    // Pingüino: manchas negras fundidas con el filtro de lava, en movimiento constante.
    const lava = await page.evaluate(() => ({
      blobs: document.querySelectorAll('.lava-black circle').length,
      filter: document.querySelector('.lava-black').getAttribute('filter'),
      running: document.getAnimations().filter(a => a.playState === 'running' && a.effect?.target?.closest?.('.lava-penguin')).length,
      orb: getComputedStyle(document.querySelector('.lava-orb')).borderRadius,
      white: getComputedStyle(document.querySelector('.lava-orb')).backgroundImage.includes('255, 255, 255')
    }));
    assert.ok(lava.blobs >= 12, 'Manchas de lava');
    assert.equal(lava.filter, 'url(#lava-goo)');
    assert.ok(lava.running >= 12, 'Animaciones en curso: ' + lava.running);
    assert.equal(lava.orb, '50%'); assert.equal(lava.white, true, 'Círculo blanco');
    const before = await page.evaluate(() => document.querySelector('.lava-black .drop-1').getBoundingClientRect().y);
    await page.waitForTimeout(900);
    assert.notEqual(await page.evaluate(() => document.querySelector('.lava-black .drop-1').getBoundingClientRect().y), before, 'La lava se mueve');

    // Herramientas: Transmitir pantalla primero y destacada.
    const tools = await page.$$eval('.tools .tool', items => items.map(item => item.id));
    assert.deepEqual(tools, ['choose-send', 'home-connection', 'home-theme', 'home-update', 'home-widget']);
    assert.equal(await page.evaluate(() => document.getElementById('choose-send').classList.contains('tool-primary')), true);

    // Tema desde el acceso directo.
    assert.equal(await page.textContent('#home-theme-label'), 'Tema claro');
    await page.click('#home-theme');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(await page.textContent('#home-theme-label'), 'Tema oscuro');
    await page.click('#home-theme');

    // Actualización: muestra la versión instalada y abre la búsqueda.
    assert.equal(await page.textContent('#home-update-label'), 'Buscar actualización');
    assert.match(await page.textContent('#home-update-hint'), /^Versión .+ instalada$/);

    // Conexión abre la configuración remota.
    await page.click('#home-connection');
    await page.waitForSelector('#settings:not([hidden])');
    await page.click('#settings-cancel');
    await page.waitForSelector('#home:not([hidden])');

    // Barra flotante: minimiza a la barra.
    const opened = app.waitForEvent('window');
    await page.click('#home-widget');
    const widget = await opened;
    await widget.waitForSelector('#bar');
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/index.html')).isVisible()), false);

    // Transmitir pantalla sigue abriendo el selector.
    await widget.dblclick('#bar');
    await page.waitForSelector('#choose-send:visible');
    await page.click('#choose-send');
    await page.waitForSelector('#picker:not([hidden])');
    console.log('OK menú principal: pingüino de lava animado en círculo blanco, Transmitir pantalla como herramienta destacada y accesos directos a Conexión, Tema, Actualización y Barra flotante.');
  } finally {
    await app?.close().catch(() => {});
    await fsp.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exit(1); });
