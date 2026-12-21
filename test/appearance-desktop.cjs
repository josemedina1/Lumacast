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
    // El menú ☰ tiene las preferencias (tema, clima, actualizaciones) al final; no navega.
    await page.click('#nav-toggle');
    await page.waitForSelector('#theme-toggle:visible');
    assert.equal(await page.getAttribute('#nav-toggle', 'aria-expanded'), 'true');
    assert.deepEqual(await page.$$eval('.nav-settings button', items => items.map(item => item.id)), ['theme-toggle', 'menu-weather', 'nav-dock', 'menu-update']);
    // Preferencias: tema y clima lado a lado; «Actualizaciones LumaCast» en la fila final.
    const pref = await page.evaluate(() => Object.fromEntries(['theme-toggle', 'menu-weather', 'menu-update'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return [id, { x: r.left, y: r.top, bottom: r.bottom }]; })));
    assert.equal(Math.round(pref['theme-toggle'].y), Math.round(pref['menu-weather'].y));
    assert.ok(pref['theme-toggle'].x < pref['menu-weather'].x);
    assert.ok(pref['menu-update'].y >= pref['menu-weather'].bottom);
    assert.equal(await page.$$eval('#nav-scroll .nav-item[data-go] .nav-icon', items => items.length), await page.$$eval('#nav-scroll .nav-item[data-go]', items => items.length));
    // «En desarrollo» es un desplegable con todas las herramientas nuevas.
    assert.equal(await page.isVisible('#nav-lab'), false);
    const settingsTop = await page.$eval('.nav-settings', el => el.getBoundingClientRect().top);
    await page.click('#nav-lab-toggle'); await page.waitForSelector('#nav-lab:visible');
    await page.waitForTimeout(500);
    // Las preferencias no se mueven y la lista no tiene scroll propio: se desplaza el menú de arriba.
    assert.equal(await page.$eval('.nav-settings', el => el.getBoundingClientRect().top), settingsTop);
    assert.equal(await page.$eval('#nav-lab', el => el.scrollHeight <= el.clientHeight + 1), true);
    await page.screenshot({ path: require('node:path').join(__dirname, '..', 'artifacts', 'menu-lateral.png') });
    assert.equal(await page.$$eval('#nav-lab .nav-lab-item', items => items.length), Number(await page.textContent('#nav-lab-count')));
    assert.equal(await page.$('#nav-drawer [data-go="home-remote"]'), null, 'Conexión remota va dentro de En desarrollo');
    await page.click('#nav-lab-toggle'); assert.equal(await page.isVisible('#nav-lab'), false);
    assert.equal(await page.isVisible('#home'), true);
    // Con el tema oscuro por defecto, el botón ofrece «Tema claro» con el sol.
    assert.equal(await page.textContent('#theme-toggle-label'), 'Tema claro');
    assert.equal(await page.getAttribute('#theme-toggle', 'data-next'), 'light');
    // Interruptor en oscuro: perilla a la izquierda y luna visible.
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-knob')).transform), 'none');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-moon')).opacity), '1');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-sun')).opacity), '0');
    assert.equal(await page.textContent('#menu-update-label'), 'Actualizaciones LumaCast');
    await page.waitForTimeout(250); await page.screenshot({ path: path.join(shots, 'menu-oscuro.png') });
    // Clic fuera y Escape cierran sin cambiar nada.
    await page.mouse.click(600, 400);
    await page.waitForSelector('#nav-drawer', { state: 'hidden' });
    await page.click('#nav-toggle'); await page.waitForSelector('#theme-toggle:visible'); await page.keyboard.press('Escape');
    await page.waitForSelector('#nav-drawer', { state: 'hidden' });
    // Cambio a claro: inmediato, el menú sigue abierto y ahora ofrece «Tema oscuro» con la luna.
    await page.click('#nav-toggle'); await page.waitForSelector('#theme-toggle:visible'); await page.click('#theme-toggle');
    assert.equal(await theme(page), 'light');
    assert.equal(await page.isVisible('#nav-drawer'), true);
    assert.equal(await page.textContent('#theme-toggle-label'), 'Tema oscuro');
    await page.waitForTimeout(700);
    // Interruptor en claro: perilla a la derecha y sol visible.
    assert.equal(await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.switch-knob')).transform).m41), 28);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-sun')).opacity), '1');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.switch-moon')).opacity), '0');
    await page.screenshot({ path: path.join(shots, 'menu-claro.png') });
    await page.keyboard.press('Escape'); await page.waitForSelector('#nav-drawer', { state: 'hidden' });
    // La tuerca de Inicio configura cada módulo: Transmitir pantalla y VPN (ya sin tema ni actualizaciones).
    await page.click('#page-settings'); await page.waitForSelector('#settings-menu:visible');
    assert.deepEqual(await page.$$eval('#settings-menu .menu-item', items => items.map(item => item.id)), ['menu-connection', 'menu-vpn', 'menu-dock']);
    await page.click('#menu-connection');
    await page.waitForSelector('#settings-form:visible');
    assert.equal(await page.isHidden('#settings-title'), true, 'Sin título «Conexión»');
    assert.equal(await page.evaluate(() => !!(document.getElementById('settings-form').compareDocumentPosition(document.querySelector('#settings .connection-info')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'Estado del receptor al final');
    assert.equal(await page.inputValue('#receiver-ip'), '192.168.130.14');
    await page.screenshot({ path: path.join(shots, 'conexion-claro.png') });
    await page.click('#settings-cancel'); await page.waitForSelector('#home:visible');
    // Teclado: flecha abajo abre el menú de la tuerca y enfoca la primera opción.
    await page.focus('#page-settings'); await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'menu-connection');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'page-settings');
    // Se recuerda al cerrar y volver a abrir la app.
    await app.close();
    page = await launch();
    assert.equal(await theme(page), 'light');
    await page.click('#nav-toggle'); await page.waitForSelector('#theme-toggle:visible'); assert.equal(await page.textContent('#theme-toggle-label'), 'Tema oscuro'); await page.click('#theme-toggle');
    assert.equal(await theme(page), 'dark');
    assert.deepEqual(errors, []);
    console.log('OK menú lateral (En desarrollo desplegable; tema, clima y actualizaciones al final) y tuerca por módulo: interruptor de tema animado con etiqueta del tema a cambiar, Conexión abre la configuración remota, clic fuera/Escape/teclado y preferencia recordada.');
  } finally { await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
