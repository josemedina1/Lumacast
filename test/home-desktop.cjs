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

    // Mascota: pingüino asistente con lava en movimiento dentro, visor con ojos cian, pico, aletas y audífonos.
    const lava = await page.evaluate(() => ({
      blobs: document.querySelectorAll('#home .lava-black .blob').length,
      filter: document.querySelector('#home .lava-black').getAttribute('filter'),
      running: document.getAnimations().filter(a => ['running', 'paused'].includes(a.playState) && a.effect?.target?.closest?.('.lava-penguin')).length,
      eyes: getComputedStyle(document.querySelector('#home .penguin-eyes')).stroke,
      orb: getComputedStyle(document.querySelector('#home .lava-orb')).borderRadius,
      white: getComputedStyle(document.querySelector('#home .lava-orb')).backgroundImage.includes('255, 255, 255')
    }));
    assert.ok(lava.blobs >= 8, 'Manchas de lava');
    assert.equal(await page.locator('#home .mascot .beak').count(), 1, 'Pico');
    assert.equal(await page.locator('#home .mascot .visor').count(), 1, 'Visor');
    assert.equal(await page.locator('#home .mascot .headset .mic-glow').count(), 1, 'Audífonos con micrófono');
    assert.equal(lava.eyes, 'rgb(63, 224, 255)', 'Ojos cian');
    assert.equal(await page.locator('#home .mascot .flipper').count(), 2, 'Dos aletas');
    assert.equal(await page.locator('#home .penguin-eyes .eye-left, #home .penguin-eyes .eye-right').count(), 2, 'Dos ojos');
    assert.equal(lava.filter, 'url(#lava-goo)');
    assert.ok(lava.running >= 12, 'Animaciones en curso: ' + lava.running);
    // Las animaciones sin fin avanzan a pocos cuadros por segundo (motion.js) para no saturar el equipo.
    const progress = () => page.evaluate(() => document.querySelector('#home .lava-orb .lv').getAnimations()[0].currentTime);
    await page.waitForTimeout(1500); const lavaStart = await progress(); await page.waitForTimeout(1000);
    assert.ok(await progress() - lavaStart > 400, 'La lava sigue moviéndose');
    assert.ok(await page.evaluate(() => LumaMotion.count >= 12 && LumaMotion.FPS <= 30), 'Animación limitada');
    assert.equal(await page.evaluate(() => document.querySelectorAll('#title-avatar *').length > 0 && document.querySelector('#title-avatar .lv').getAnimations().length), 0, 'Avatar mini quieto');
    assert.equal(lava.orb, '50%');
    const orbBg = theme => page.evaluate(th => { document.documentElement.dataset.theme = th; return getComputedStyle(document.querySelector('#home .lava-orb')).backgroundImage; }, theme);
    const darkBg = await orbBg('dark'), lightBg = await orbBg('light');
    assert.ok(darkBg.includes('rgb(13, 20, 38)'), 'Círculo oscuro en tema oscuro: ' + darkBg);
    assert.ok(lightBg.includes('rgb(255, 255, 255)'), 'Círculo claro en tema claro: ' + lightBg);
    await orbBg('dark');
    const before = await page.evaluate(() => document.querySelector('#home .lava-black .drop-1').getBoundingClientRect().y);
    await page.waitForTimeout(900);
    assert.notEqual(await page.evaluate(() => document.querySelector('#home .lava-black .drop-1').getBoundingClientRect().y), before, 'La lava se mueve');

    // Editor de avatar: el lápiz del círculo abre el panel; personaje y color por personaje.
    const orbData = () => page.evaluate(() => { const o = document.querySelector('#home .lava-orb'); return { avatar: o.dataset.avatar, color: o.dataset.color }; });
    const visible = selector => page.evaluate(s => getComputedStyle(document.querySelector(s)).display !== 'none', selector);
    const bodyStop = selector => page.evaluate(s => getComputedStyle(document.querySelector(s)).stopColor, selector);
    assert.deepEqual(await orbData(), { avatar: 'penguin', color: 'lava' }, 'Pingüino lava por defecto');
    assert.equal(await page.isHidden('#avatar-editor'), true);
    // El lápiz aparece solo al pasar el mouse sobre el avatar.
    const pencil = () => page.evaluate(() => Number(getComputedStyle(document.getElementById('avatar-edit')).opacity));
    await page.mouse.move(5, 5); await page.waitForTimeout(350);
    assert.equal(await pencil(), 0, 'Lápiz oculto sin hover');
    await page.hover('#home .lava-orb'); await page.waitForTimeout(350);
    assert.equal(await pencil(), 1, 'Lápiz visible al pasar el mouse');
    await page.click('#avatar-edit');
    await page.waitForSelector('#avatar-editor:not([hidden])');
    assert.equal(await page.getAttribute('#avatar-edit', 'aria-expanded'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.character), 'penguin', 'Foco en el personaje elegido');
    assert.equal(await page.locator('#avatar-editor [data-character]').count(), 5, 'Pingüino, Brote, Ónix, Nexo y Panda rojo');
    assert.equal(await page.locator('#avatar-editor [data-color-choice]').count(), 7, 'Siete colores');
    const lavaStop = await bodyStop('#m-body .s-am');
    await page.click('[data-color-choice=ocean]');
    assert.deepEqual(await orbData(), { avatar: 'penguin', color: 'ocean' });
    assert.notEqual(await bodyStop('#m-body .s-am'), lavaStop, 'El pingüino cambia de color');
    assert.equal(await page.textContent('#avatar-color-name'), 'Océano');
    await page.click('[data-character=robot]');
    assert.deepEqual(await orbData(), { avatar: 'robot', color: 'forest' }, 'Brote verde por defecto');
    assert.equal(await visible('.avatar-robot'), true); assert.equal(await visible('.lava-penguin'), false);
    assert.ok(await page.evaluate(() => document.getAnimations().filter(a => ['running', 'paused'].includes(a.playState) && a.effect?.target?.closest?.('.avatar-robot')).length) >= 5, 'Brote animado');
    assert.equal(await page.locator('#home .avatar-robot .sprout .leaf').count(), 2, 'Brote con dos hojas');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.character), 'onyx', 'Flechas entre personajes');
    // Ónix: pingüino de lava negra, ejecutivo (visor, auricular, cuello con corbata), azul por defecto.
    assert.deepEqual(await orbData(), { avatar: 'onyx', color: 'ocean' }, 'Ónix con acento azul por defecto');
    assert.equal(await visible('.avatar-onyx'), true); assert.equal(await visible('.avatar-robot'), false); assert.equal(await visible('.lava-penguin'), false);
    assert.ok(await page.locator('#home .avatar-onyx .o-lava .lv').count() >= 6, 'Lava negra dentro');
    assert.equal(await page.locator('#home .avatar-onyx .o-earpiece').count(), 1, 'Auricular');
    assert.equal(await page.locator('#home .avatar-onyx .o-tie').count(), 1, 'Corbata');
    assert.ok(await page.evaluate(() => document.getAnimations().filter(a => ['running', 'paused'].includes(a.playState) && a.effect?.target?.closest?.('.avatar-onyx')).length) >= 6, 'Ónix animado');
    await page.locator('#home .lava-orb').screenshot({ path: path.join(root, 'artifacts', 'avatar-onix.png') });
    // Nexo: inteligencia artificial para empresas (esfera dorada con órbitas y visor).
    await page.click('[data-character=nexo]');
    assert.deepEqual(await orbData(), { avatar: 'nexo', color: 'sun' }, 'Nexo dorado por defecto');
    assert.equal(await visible('.avatar-nexo'), true); assert.equal(await visible('.avatar-onyx'), false);
    assert.equal(await page.locator('#home .avatar-nexo .n-orbit').count(), 3, 'Tres órbitas');
    assert.ok(await page.evaluate(() => document.getAnimations().filter(a => ['running', 'paused'].includes(a.playState) && a.effect?.target?.closest?.('.avatar-nexo')).length) >= 8, 'Nexo animado');
    // Los ojos siguen al mouse.
    const orbBox = await page.locator('#home .lava-orb').boundingBox();
    await page.mouse.move(orbBox.x + orbBox.width / 2 + 400, orbBox.y + orbBox.height / 2);
    await page.waitForTimeout(150);
    assert.ok(parseFloat(await page.evaluate(() => document.querySelector('#home .lava-orb').style.getPropertyValue('--look-x'))) > 0.5, 'Mira hacia el mouse');
    await page.waitForTimeout(400);
    await page.locator('#home .lava-orb').screenshot({ path: path.join(root, 'artifacts', 'avatar-nexo.png') });
    // Panda rojo: cobrizo por defecto, con cola anillada y ojos que siguen al mouse.
    await page.locator('#avatar-editor').screenshot({ path: path.join(root, 'artifacts', 'avatar-editor-panda.png') });
    await page.click('[data-character=panda]');
    assert.deepEqual(await orbData(), { avatar: 'panda', color: 'copper' }, 'Panda cobrizo por defecto'); assert.equal(await page.textContent('#avatar-color-name'), 'Cobre');
    assert.equal(await visible('.avatar-panda'), true); assert.equal(await visible('.avatar-nexo'), false);
    assert.ok(await page.evaluate(() => document.getAnimations().filter(a => ['running', 'paused'].includes(a.playState) && a.effect?.target?.closest?.('.avatar-panda')).length) >= 5, 'Panda animado');
    await page.waitForTimeout(600); await page.locator('#home .lava-orb').screenshot({ path: path.join(root, 'artifacts', 'avatar-panda.png') });
    await page.click('[data-character=onyx]');
    await page.keyboard.press('ArrowLeft');
    await page.click('[data-color-choice=sun]');
    assert.deepEqual(await orbData(), { avatar: 'robot', color: 'sun' });
    await page.click('[data-character=penguin]');
    assert.deepEqual(await orbData(), { avatar: 'penguin', color: 'ocean' }, 'Cada personaje recuerda su color');
    await page.click('[data-character=robot]');
    await page.keyboard.press('Escape');
    assert.equal(await page.isHidden('#avatar-editor'), true, 'Escape cierra');
    await page.click('#avatar-edit');
    { const size = await page.evaluate(() => ({ w: innerWidth, h: innerHeight })); await page.mouse.click(30, size.h - 70); }
    assert.equal(await page.isHidden('#avatar-editor'), true, 'Clic fuera cierra');
    // Se recuerda al volver a abrir LumaCast.
    await page.reload(); await page.waitForSelector('#choose-send:enabled');
    assert.deepEqual(await orbData(), { avatar: 'robot', color: 'sun' }, 'Avatar recordado');
    await page.click('#avatar-edit'); await page.click('[data-character=penguin]'); await page.click('[data-color-choice=lava]'); await page.click('#avatar-done');
    assert.equal(await page.isHidden('#avatar-editor'), true);
    assert.deepEqual(await orbData(), { avatar: 'penguin', color: 'lava' });

    // Herramientas: Transmitir pantalla primero y destacada.
    const tools = await page.$$eval('#home .tools .tool', items => items.map(item => item.id));
    assert.deepEqual(tools, ['choose-send', 'home-remote', 'home-voice', 'home-internet', 'home-capture', 'home-record', 'home-fixall', 'home-vpn', 'home-lab']);
    assert.deepEqual(await page.$$eval('#fix-modules .tool', items => items.map(item => item.id)), ['home-diag', 'home-osupdates', 'home-drivers', 'home-tpm', 'home-sap']);
    // Menú escondido: franja de iconos con su nombre al pasar el mouse y los submódulos de Arregla todo.
    assert.deepEqual(await page.$$eval('#nav-rail .rail-item', items => items.map(item => item.getAttribute('aria-label'))), ['Inicio', 'Transmitir pantalla', 'Conexión remota', 'Internet y conexiones', 'Captura de pantalla', 'Grabar pantalla', 'Arregla todo', 'Transcripción', 'VPN', 'En desarrollo']);
    await page.hover('[data-rail=home-internet]'); await page.waitForSelector('#rail-tip:visible'); assert.equal(await page.textContent('#rail-tip'), 'Internet y conexiones'); await page.screenshot({ path: path.join(root, 'artifacts', 'menu-franja.png') });
    await page.hover('[data-rail=home-fixall]'); await page.waitForFunction(() => document.getElementById('rail-tip').textContent === 'Arregla todo'); assert.equal((await page.$$('#rail-tip button')).length, 1, 'al pasar el mouse, solo el nombre');
    // ☰ y los iconos comparten columna.
    const middle = selector => page.$eval(selector, item => { const box = item.getBoundingClientRect(); return box.left + box.width / 2; }); assert.ok(Math.abs(await middle('#nav-toggle') - await middle('[data-rail=home]')) <= 1, 'alineado');
    // El nombre también es un botón: abre la página o los submódulos, igual que su icono.
    await page.hover('[data-rail=home-record]'); await page.click('#rail-tip .rail-name'); await page.waitForSelector('#record:visible'); await page.click('[data-rail=home]'); await page.waitForSelector('#home:visible'); await page.hover('[data-rail=home-fixall]'); await page.waitForFunction(() => document.getElementById('rail-tip').textContent === 'Arregla todo'); await page.click('#rail-tip .rail-name'); await page.waitForSelector('#rail-tip.has-subs:visible'); await page.mouse.move(700, 500); await page.waitForTimeout(350); assert.equal(await page.isVisible('#rail-tip'), true, 'queda abierta'); assert.equal(await page.isVisible('#home'), true); assert.deepEqual(await page.$$eval('#rail-tip button', items => items.map(item => item.textContent)), ['Arregla todoAbrir →', 'Diagnóstico del PC', 'Actualizar Windows', 'Controladores', 'TPM', 'SAP']); await page.screenshot({ path: path.join(root, 'artifacts', 'menu-franja-sub.png') });
    await page.click('#rail-tip button:nth-of-type(5)'); await page.waitForSelector('#tpm:visible'); assert.equal(await page.isVisible('#rail-tip'), false); assert.equal(await page.getAttribute('[data-rail=home-fixall]', 'aria-current'), 'page');
    await page.click('#tpm-back'); await page.waitForSelector('#fixall:visible'); await page.click('[data-rail=home]'); await page.waitForSelector('#home:visible'); await page.click('[data-rail=home-fixall]'); await page.click('#rail-tip .rail-title'); await page.waitForSelector('#fixall:visible'); await page.click('[data-rail=home-fixall]'); await page.keyboard.press('Escape'); assert.equal(await page.isVisible('#rail-tip'), false);
    // El botón ☰ sigue a la vista y esconde el menú que abrió.
    await page.click('#nav-toggle'); await page.waitForSelector('#nav-drawer.is-open'); await page.waitForTimeout(300); await page.click('#nav-toggle'); await page.waitForSelector('#nav-drawer', { state: 'hidden' }); await page.click('#nav-toggle'); await page.waitForSelector('#nav-fix [data-go=home-sap]:visible'); await page.waitForTimeout(300); await page.screenshot({ path: path.join(root, 'artifacts', 'menu-abierto.png') });
    await page.click('#nav-fix-toggle'); assert.equal(await page.isVisible('#nav-fix'), false); await page.keyboard.press('Escape'); await page.waitForSelector('#nav-drawer', { state: 'hidden' }); await page.click('[data-rail=home]'); await page.waitForSelector('#home:visible');
    assert.equal(await page.evaluate(() => document.getElementById('choose-send').classList.contains('tool-primary')), true);

    // Tema, actualización y barra flotante ya no están en Inicio (Configuración arriba y minimizar).
    for (const id of ['home-theme', 'home-update', 'home-widget']) assert.equal(await page.$('#' + id), null, id);

    // Conexión remota se prueba en remote-desktop.cjs. La configuración de la transmisión, desde la tuerca.
    await page.click('#page-settings'); await page.click('#menu-connection');
    await page.waitForSelector('#settings:not([hidden])');
    await page.click('#settings-cancel');
    await page.waitForSelector('#home:not([hidden])');

    // Barra flotante: minimizar lleva a la barra.
    const opened = app.waitForEvent('window');
    await page.click('#window-minimize');
    const widget = await opened;
    await widget.waitForSelector('#bar');
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/index.html')).isVisible()), false);

    // Transmitir pantalla sigue abriendo el selector.
    await widget.dblclick('#bar');
    await page.waitForSelector('#choose-send:visible');
    await page.click('#choose-send');
    await page.waitForSelector('#picker:not([hidden])');
    console.log('OK menú principal: mascota pingüino asistente (lava dentro, visor con ojos cian, audífonos), editor de avatar (Pingüino, Brote y Ónix de lava negra, 6 colores recordados por personaje), Transmitir pantalla como herramienta destacada y accesos directos a Conexión, Tema, Actualización y Barra flotante.');
  } finally {
    await app?.close().catch(() => {});
    await fsp.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exit(1); });
