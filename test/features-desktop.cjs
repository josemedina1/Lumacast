// Funciones visibles: «Solo transmitir» en un emisor y en un receptor, PIN, elección una por una y barra flotante.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..'), shot = name => path.join(root, 'artifacts', name + '.png');
const launch = async temp => { const app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp] }); const page = await app.firstWindow(); page.setDefaultTimeout(12000); page.errors = []; page.on('pageerror', e => page.errors.push(e.message)); return { app, page }; };
const folder = async role => { const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-func-')); await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role, receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false })); return temp; };
const visible = page => page.$$eval('button, input, select, a', nodes => nodes.filter(n => n.checkVisibility({ visibilityProperty: true }) && !n.closest('.window-controls,.titlebar,#window-bar')).map(n => n.id || n.textContent.trim()).filter(id => !id.startsWith('window-')));
const size = app => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find(x => x.webContents.getURL().endsWith('/index.html')), b = w.getBounds(); return { ...b, resizable: w.isResizable() }; });
// La ventana mide justo lo que ocupa el contenido: ni cortado ni vacío.
const fits = async (app, page) => { const b = await size(app), bottom = await page.evaluate(() => document.querySelector('main').getBoundingClientRect().bottom); assert.ok(Math.abs(b.width - 440) <= 3 && b.height >= bottom - 1 && b.height - bottom <= 4 && !b.resizable, 'Ventana compacta ' + JSON.stringify({ ...b, bottom })); return b; };
const gear = page => page.evaluate(() => { const r = document.getElementById('page-settings').getBoundingClientRect(); return { right: Math.round(innerWidth - r.right), middle: Math.round(r.top + r.height / 2) }; });
const same = (a, b) => assert.ok(Math.abs(a.right - b.right) <= 12 && Math.abs(a.middle - b.middle) <= 6, 'La tuerca no se mueve ' + JSON.stringify([a, b]));
const settle = page => page.waitForTimeout(350);

async function sender() {
  const temp = await folder('sender'); let { app, page } = await launch(temp);
  try {
    await page.waitForSelector('#choose-send:enabled');
    const place = await gear(page); await page.click('#page-settings'); await page.click('#menu-features'); await page.waitForSelector('#features-body:visible'); await settle(page);
    assert.equal(await page.getAttribute('#features-all', 'aria-pressed'), 'true');
    assert.equal(await page.locator('#features-list input:checked').count(), 21);
    await page.screenshot({ path: shot('funciones-panel') });
    await page.click('#features-cast'); assert.equal(await page.locator('#features-list input:checked').count(), 3, 'Transmitir, avatar y barra');
    await page.fill('#features-pin', '4821'); await page.click('#features-form [type=submit]');
    await page.waitForSelector('#features-dialog', { state: 'hidden' }); await settle(page);
    assert.deepEqual(await visible(page), ['page-settings', 'choose-send'], 'Solo queda Transmitir pantalla');
    const small = await fits(app, page); same(place, await gear(page)); await page.screenshot({ path: shot('solo-transmitir') });
    // Ni la IA, ni avisos, ni atajos abren lo oculto; transmitir sí funciona.
    await page.evaluate(() => { openInternet(); }); assert.equal(await page.isVisible('#home'), true);
    await page.click('#choose-send'); await page.waitForSelector('#picker:visible'); await settle(page); await page.screenshot({ path: shot('solo-transmitir-selector') });
    assert.ok(Math.abs((await size(app)).width - 900) <= 3, 'Crece para elegir'); assert.equal(await page.isVisible('#page-settings'), true); await page.click('#picker-back'); await page.waitForSelector('#home:visible'); await settle(page);
    for (let i = 0; i < 4; i++) { await page.click('#choose-send'); await page.waitForSelector('#picker:visible'); await settle(page); assert.ok(Math.abs((await size(app)).width - 900) <= 3, 'No suma píxeles'); await page.click('#picker-back'); await page.waitForSelector('#home:visible'); await settle(page); }
    const back = await fits(app, page); assert.ok(Math.abs(back.x - small.x) <= 3 && Math.abs(back.y - small.y) <= 3, 'Vuelve a su lugar ' + JSON.stringify({ small, back }));
    await page.evaluate(() => status('No se pudo conectar con el receptor. Revisa que esté encendido.', true)); await settle(page); assert.ok((await fits(app, page)).height > small.height, 'Cabe el aviso de error'); await page.screenshot({ path: shot('solo-transmitir-error') }); await page.evaluate(() => status('Listo para compartir.'));
    // Barra flotante: solo Inicio y Transmitir.
    const opened = app.waitForEvent('window'); await page.click('#window-minimize'); const widget = await opened; await widget.waitForSelector('#bar'); await widget.waitForTimeout(900);
    const bubbles = () => widget.$$eval('.bubble', nodes => nodes.filter(n => !n.classList.contains('feature-off') && !n.classList.contains('off-set') && !n.classList.contains('bubble-add')).map(n => n.id));
    await widget.evaluate(() => toggleMenu('tools')); await widget.waitForTimeout(900); assert.deepEqual((await bubbles()).sort(), ['tool-cast', 'tool-home']);
    assert.equal(await widget.isVisible('#weather-credit'), false); await widget.screenshot({ path: shot('solo-transmitir-barra') });
    await widget.evaluate(() => toggleMenu('settings')); await widget.waitForTimeout(900); assert.deepEqual(await bubbles(), ['tool-menu']);
    await app.close();
    // Se recuerda al reiniciar; el PIN protege el panel y la configuración.
    ({ app, page } = await launch(temp)); await page.waitForSelector('#choose-send:enabled'); await settle(page);
    assert.deepEqual(await visible(page), ['page-settings', 'choose-send']); await fits(app, page);
    await assert.rejects(page.evaluate(() => tsg.saveConfiguration({ role: 'receiver', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false })), /configurado por TI/);
    await page.click('#page-settings'); await page.waitForSelector('#features-unlock:visible'); assert.equal(await page.isVisible('#features-body'), false);
    await page.fill('#features-unlock-pin', '1111'); await page.click('#features-unlock [type=submit]'); await page.waitForFunction(() => /incorrecto/.test(document.getElementById('features-message').textContent)); await page.screenshot({ path: shot('funciones-pin') });
    await page.fill('#features-unlock-pin', '4821'); await page.click('#features-unlock [type=submit]'); await page.waitForSelector('#features-body:visible');
    // Rol e IP del receptor desde el panel.
    await page.click('#features-connection'); await page.waitForSelector('#settings:visible'); await page.fill('#receiver-ip', '127.0.0.2'); await page.click('#save-settings'); await page.waitForSelector('#home:visible');
    assert.equal(JSON.parse(await fs.readFile(path.join(temp, 'settings.json'), 'utf8')).receiverHost, '127.0.0.2');
    // Una por una, sin PIN: vuelven el menú y la tuerca con lo elegido.
    await page.keyboard.press('Control+Shift+F'); await page.fill('#features-unlock-pin', '4821'); await page.click('#features-unlock [type=submit]'); await page.waitForSelector('#features-body:visible');
    await page.check('#features-list input[value=vpn]'); await page.check('#features-list input[value=look]'); await page.click('#features-pin-remove'); await page.click('#features-form [type=submit]'); await page.waitForSelector('#features-dialog', { state: 'hidden' }); await settle(page);
    assert.ok(Math.abs((await size(app)).width - 1080) <= 3, 'Tamaño normal con más funciones'); assert.deepEqual(await page.$$eval('.rail-item', n => n.map(x => x.dataset.rail)), ['home', 'choose-send', 'home-vpn']); assert.deepEqual((await visible(page)).filter(Boolean).sort(), ['avatar-edit', 'choose-send', 'home-vpn', 'nav-toggle', 'page-help', 'page-settings']); await page.screenshot({ path: shot('funciones-elegidas') });
    await page.click('#nav-toggle'); await settle(page); assert.deepEqual(await page.$$eval('#nav-drawer [data-go]', n => n.filter(x => x.checkVisibility()).map(x => x.dataset.go)), ['home', 'choose-send', 'home-vpn']); await page.keyboard.press('Escape'); await settle(page);
    await page.click('#page-settings'); await page.click('#menu-features'); await page.waitForSelector('#features-body:visible'); await page.click('#features-all'); await page.click('#features-form [type=submit]'); await page.waitForSelector('#home-fixall:visible');
    // Con Arregla todo oculto, un submódulo permitido vuelve al inicio, al menú y a la franja.
    await page.click('#page-settings'); await page.click('#menu-features'); await page.waitForSelector('#features-body:visible'); await page.uncheck('#features-list input[value=fixall]'); await page.uncheck('#features-list input[value=drivers]'); await page.click('#features-form [type=submit]'); await page.waitForSelector('#home #home-sap:visible'); assert.equal(await page.isVisible('#home-drivers'), false);
    assert.ok((await page.$$eval('.rail-item', n => n.map(x => x.dataset.rail))).includes('home-tpm')); await page.click('#nav-toggle'); await page.waitForSelector('#nav-fix [data-go=home-sap]:visible'); await page.click('#nav-fix [data-go=home-sap]'); await page.waitForSelector('#sap:visible'); await page.click('#sap-back'); await page.waitForSelector('#home:visible');
    assert.deepEqual(page.errors, []);
  } finally { await app.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
}
async function receiver() {
  const temp = await folder('receiver'); await fs.writeFile(path.join(temp, 'features.json'), JSON.stringify({ shown: ['cast'], pin: null }));
  const { app, page } = await launch(temp);
  try {
    await page.waitForSelector('#receiver:visible'); await settle(page); await page.screenshot({ path: shot('solo-transmitir-receptor') });
    assert.deepEqual(await visible(page), ['page-settings'], 'Receptor sin herramientas');
    // En espera, aunque tenga el foco, la animación descansa; al mover el mouse vuelve.
    const moving = () => page.evaluate(() => LumaMotion.running); await page.evaluate(() => { LumaMotion.setFocused(true); }); assert.equal(await moving(), true); await page.waitForTimeout(12600); assert.equal(await moving(), false, 'Receptor en espera quieto'); await page.screenshot({ path: shot('receptor-quieto'), timeout: 3000 }).catch(() => {}); // quieta no dibuja cuadros: la captura es opcional
    await page.mouse.move(300, 300); await page.waitForTimeout(100); assert.equal(await moving(), true);
    await page.evaluate(() => { document.body.classList.remove('waiting'); LumaMotion.wake(); }); await page.waitForTimeout(12600); assert.equal(await moving(), true, 'Fuera de la espera sigue con el foco'); await page.evaluate(() => document.body.classList.add('waiting'));
    await page.click('#page-settings'); await page.waitForSelector('#features-body:visible'); assert.equal(await page.getAttribute('#features-cast', 'aria-pressed'), 'true');
    await page.click('#features-close'); assert.equal(await page.isVisible('#receiver'), true); assert.deepEqual(page.errors, []);
  } finally { await app.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
}
// Sin avatar ni barra flotante.
async function plain() {
  const temp = await folder('sender'); let { app, page } = await launch(temp);
  const state = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => ({ url: w.webContents.getURL().split('/').pop(), visible: w.isVisible(), min: w.isMinimized() })));
  const until = async (check, label) => { for (let i = 0; i < 60; i++) { if (check(await state())) return; await new Promise(r => setTimeout(r, 100)); } throw new Error('Tiempo agotado: ' + label + ' ' + JSON.stringify(await state())); };
  const main = list => list.find(w => w.url === 'index.html'), bar = list => list.find(w => w.url === 'widget.html');
  const restore = () => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find(x => x.webContents.getURL().endsWith('/index.html')); w.restore(); w.show(); });
  try {
    await page.waitForSelector('#choose-send:enabled'); await page.keyboard.press('Control+Shift+F'); await page.waitForSelector('#features-body:visible');
    await page.click('#features-cast'); await page.uncheck('#features-list input[value=avatar]'); await page.uncheck('#features-list input[value=widget]');
    assert.equal(await page.getAttribute('#features-cast', 'aria-pressed'), 'true'); await page.click('#features-form [type=submit]'); await page.waitForSelector('#features-dialog', { state: 'hidden' }); await settle(page);
    assert.equal(await page.isVisible('#home .lava-orb'), false); assert.equal(await page.isVisible('#title-avatar'), false); assert.deepEqual(await visible(page), ['page-settings', 'choose-send']);
    await fits(app, page); await page.screenshot({ path: shot('solo-transmitir-sin-avatar') });
    // Minimizar y la X: queda en la barra de tareas, sin barra flotante, y se puede volver a abrir.
    for (const button of ['#window-minimize', '#window-close']) {
      await page.click(button); await until(list => main(list)?.min, button); await new Promise(r => setTimeout(r, 900));
      assert.ok(!bar(await state())?.visible, 'Sin barra flotante tras ' + button); await restore(); await until(list => main(list).visible && !main(list).min, 'restaurada'); await settle(page); await fits(app, page);
    }
    await app.close(); ({ app, page } = await launch(temp)); await page.waitForSelector('#choose-send:enabled'); assert.equal(await page.isVisible('#home .lava-orb'), false, 'Se recuerda');
    // Al volver a activarla, minimizar muestra otra vez la barra.
    await page.keyboard.press('Control+Shift+F'); await page.waitForSelector('#features-body:visible'); await page.check('#features-list input[value=widget]'); await page.click('#features-form [type=submit]'); await page.waitForSelector('#features-dialog', { state: 'hidden' });
    await page.click('#window-minimize'); await until(list => bar(list)?.visible, 'barra flotante de nuevo');
    // Salir de Solo transmitir con la tuerca.
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find(x => x.webContents.getURL().endsWith('/index.html')); w.restore(); w.show(); });
    await page.click('#page-settings'); await page.click('#features-all'); await page.click('#features-form [type=submit]'); await page.waitForSelector('#home-fixall:visible'); assert.equal(await page.isVisible('#page-settings'), true);
  } finally { await app.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
  // Receptor sin barra: la X lo deja funcionando junto al reloj.
  const other = await folder('receiver'); await fs.writeFile(path.join(other, 'features.json'), JSON.stringify({ version: 2, shown: ['cast'], pin: null })); ({ app, page } = await launch(other));
  try {
    await page.waitForSelector('#receiver:visible'); assert.match(await page.textContent('.receiver-caption'), /icono junto al reloj/); assert.doesNotMatch(await page.textContent('.receiver-caption'), /flotante/);
    await page.click('#window-close'); await until(list => !main(list).visible, 'receptor oculto'); await new Promise(r => setTimeout(r, 700)); assert.ok(!bar(await state())?.visible);
  } finally { await app.close().catch(() => {}); await fs.rm(other, { recursive: true, force: true }).catch(() => {}); }
}
Promise.all([sender(), plain()]).then(receiver).then(() => console.log('OK Funciones visibles: Solo transmitir (emisor, receptor y barra flotante), se recuerda, PIN, rol e IP desde el panel elección una por una y sin avatar ni barra flotante.')).catch(error => { console.error(error); process.exitCode = 1; });
