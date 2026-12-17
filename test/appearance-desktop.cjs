// Botón Configuración: menú con Tema claro / Tema oscuro / Conexión. Persistencia del tema y capturas.
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-theme-'));
  const shots = path.join(root, 'artifacts'); await fs.mkdir(shots, { recursive: true });
  const errors = []; let app;
  const launch = async () => {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp] });
    const page = await app.firstWindow(); page.setDefaultTimeout(20000); page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({ width: 1100, height: 720 });
    await page.waitForSelector('#choose-send:enabled'); return page;
  };
  const theme = page => page.evaluate(() => document.documentElement.dataset.theme);
  try {
    await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '192.168.130.14', quality: 'balanced', autoStartReceiver: true }));
    let page = await launch();
    assert.equal(await theme(page), 'dark');
    // El botón abre el menú; no navega.
    await page.click('#settings-button');
    await page.waitForSelector('#settings-menu:visible');
    assert.equal(await page.getAttribute('#settings-button', 'aria-expanded'), 'true');
    assert.equal(await page.isVisible('#home'), true);
    // Con el tema oscuro por defecto, el botón ofrece «Tema claro» con el sol.
    assert.equal(await page.textContent('#theme-toggle-label'), 'Tema claro');
    assert.equal(await page.getAttribute('#theme-toggle', 'data-next'), 'light');
    // Interruptor en oscuro: perilla a la izquierda y luna visible.
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-knob')).transform), 'none');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-moon')).opacity), '1');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-sun')).opacity), '0');
    assert.equal(await page.textContent('#menu-update span:not(.menu-icon)'), 'Buscar actualización');
    await page.waitForTimeout(250); await page.screenshot({ path: path.join(shots, 'menu-oscuro.png') });
    // Clic fuera y Escape cierran sin cambiar nada.
    await page.mouse.click(300, 400);
    assert.equal(await page.isVisible('#settings-menu'), false);
    await page.click('#settings-button'); await page.keyboard.press('Escape');
    assert.equal(await page.isVisible('#settings-menu'), false);
    // Cambio a claro: inmediato, el menú sigue abierto y ahora ofrece «Tema oscuro» con la luna.
    await page.click('#settings-button'); await page.click('#theme-toggle');
    assert.equal(await theme(page), 'light');
    assert.equal(await page.isVisible('#settings-menu'), true);
    assert.equal(await page.textContent('#theme-toggle-label'), 'Tema oscuro');
    await page.waitForTimeout(700);
    // Interruptor en claro: perilla a la derecha y sol visible.
    assert.equal(await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.switch-knob')).transform).m41), 28);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-sun')).opacity), '1');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-moon')).opacity), '0');
    await page.screenshot({ path: path.join(shots, 'menu-claro.png') });
    // Conexión abre la configuración de la conexión remota.
    await page.click('#menu-connection');
    await page.waitForSelector('#settings-form:visible');
    assert.equal(await page.isHidden('#settings-title'), true, 'Sin título «Conexión»');
    assert.equal(await page.evaluate(() => !!(document.getElementById('settings-form').compareDocumentPosition(document.querySelector('#settings .connection-info')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'Estado del receptor al final');
    assert.equal(await page.inputValue('#receiver-ip'), '192.168.130.14');
    await page.screenshot({ path: path.join(shots, 'conexion-claro.png') });
    await page.click('#settings-cancel'); await page.waitForSelector('#home:visible');
    // Teclado: flecha abajo abre el menú y enfoca el tema activo.
    await page.focus('#settings-button'); await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'theme-toggle');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'settings-button');
    // Se recuerda al cerrar y volver a abrir la app.
    await app.close();
    page = await launch();
    assert.equal(await theme(page), 'light');
    await page.click('#settings-button'); assert.equal(await page.textContent('#theme-toggle-label'), 'Tema oscuro'); await page.click('#theme-toggle');
    assert.equal(await theme(page), 'dark');
    assert.deepEqual(errors, []);
    console.log('OK menú Configuración: interruptor de tema animado con etiqueta del tema a cambiar, Conexión abre la configuración remota, clic fuera/Escape/teclado y preferencia recordada.');
  } finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
