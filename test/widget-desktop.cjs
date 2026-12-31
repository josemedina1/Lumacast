// Barra flotante: al minimizar aparece sobre la barra de tareas con red y clima, despliega
// las burbujas, cambia el tema en ambas ventanas y «Menú» vuelve a abrir LumaCast.
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const { execFileSync } = require('node:child_process');
// Mueve el cursor real de Windows (el arrastre sigue al cursor del sistema, no a eventos simulados).
const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const cursor = (x, y) => execFileSync(psExe, ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x},${y}); [System.Windows.Forms.Cursor]::Position.X`]);
const cursorNow = () => execFileSync(psExe, ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $p=[System.Windows.Forms.Cursor]::Position; "$($p.X),$($p.Y)"']).toString().trim().split(',').map(Number);
const root = path.resolve(__dirname, '..');
const artifacts = path.join(root, 'artifacts');

const mainState = app => app.evaluate(({ BrowserWindow }) => {
  const w = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/index.html'));
  return { visible: w.isVisible(), minimized: w.isMinimized() };
});
const widgetInfo = app => app.evaluate(({ BrowserWindow, screen }) => {
  const w = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/widget.html'));
  const display = screen.getPrimaryDisplay();
  return w ? { visible: w.isVisible(), bounds: w.getBounds(), top: w.isAlwaysOnTop(), display: display.bounds, work: display.workArea } : null;
});
const near = (value, expected) => Math.abs(value - expected) <= 1; // escalado de Windows
async function waitFor(check, label, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error('Tiempo agotado: ' + label);
}

(async () => {
  await fsp.mkdir(artifacts, { recursive: true });
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumacast-widget-'));
  let app;
  try {
    await fsp.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    await page.waitForSelector('#choose-send:enabled');
    assert.equal(await widgetInfo(app), null, 'La barra no existe mientras la app está abierta');

    // Minimizar con el botón de la app: se oculta la ventana y aparece la barra flotante.
    const opened = app.waitForEvent('window');
    await page.click('#window-minimize');
    const widget = await opened;
    await widget.waitForLoadState('domcontentloaded');
    await waitFor(async () => (await widgetInfo(app))?.visible, 'barra visible');
    assert.equal((await mainState(app)).visible, false, 'La ventana principal se oculta');
    const info = await widgetInfo(app);
    assert.equal(info.top, true, 'Siempre encima');
    assert.ok(near(info.bounds.x, info.display.x + 8), 'Esquina izquierda');
    assert.ok(near(info.bounds.height, 40), 'Alto de barra ' + info.bounds.height);
    const taskbar = info.display.y + info.display.height - (info.work.y + info.work.height);
    if (taskbar >= 36) assert.ok(info.bounds.y >= info.work.y + info.work.height - 1, 'Dentro de la barra de tareas');

    // Red y clima en vivo (datos fijos en modo prueba).
    await waitFor(async () => (await widget.textContent('#net-ping')) === '4 ms', 'latencia');
    assert.equal(await widget.textContent('#net-down'), '↓ 1.2 MB/s');
    assert.match(await widget.textContent('#net-detail'), /↑ 0\.08 MB\/s · Wi-Fi 92%/);
    assert.equal(await widget.textContent('#weather-temp'), '21°');
    assert.equal(await widget.textContent('#weather-text'), 'Despejado');
    assert.equal(await widget.textContent('#weather-city'), 'Santiago · OpenWeather');
    assert.match(await widget.getAttribute('.cell.weather', 'title'), /sensación 20°[\s\S]*Humedad 40%[\s\S]*Datos: OpenWeather/);
    await widget.locator('#bar').screenshot({ path: path.join(artifacts, 'barra-flotante.png') });
    // Diseño compacto: avatar a la izquierda; a su lado el clima unos segundos y luego la conexión
    // (icono en verde, amarillo o rojo según la latencia, con los ms debajo).
    await widget.waitForFunction(() => !document.getElementById('stage').classList.contains('emerge') && !document.getElementById('logo').getAnimations().some(item => item.animationName === 'wp-land')); // termina la entrada
    { const logo = await widget.evaluate(() => { const r = document.getElementById('logo').getBoundingClientRect(); return { x: r.x + r.width / 2, w: r.width }; });
      assert.ok(Math.abs(logo.x - 22) <= 2, 'Avatar a la izquierda ' + logo.x);
      assert.ok(logo.w <= 30.5, 'Avatar pequeño ' + logo.w);
      assert.ok(near(info.bounds.width, 196), 'Barra compacta ' + info.bounds.width);
      const view = () => widget.evaluate(() => { const s = document.getElementById('stage'); const o = id => getComputedStyle(document.querySelector(id)).opacity; return { view: s.dataset.view, weather: o('.bar .weather'), net: o('.bar .net') }; });
      assert.equal((await view()).view, 'weather', 'Primero el clima');
      await widget.locator('#bar').screenshot({ path: path.join(artifacts, 'barra-clima.png') });
      await waitFor(async () => (await view()).view === 'network', 'luego la conexión', 9000);
      await waitFor(async () => (await view()).net === '1', 'conexión visible');
      assert.equal(await widget.textContent('#net-ms'), '4 ms');
      assert.equal(await widget.getAttribute('#net-icon', 'data-quality'), 'good', 'Verde con 4 ms');
      assert.equal(await widget.evaluate(() => getComputedStyle(document.getElementById('net-icon')).color), 'rgb(61, 220, 132)');
      assert.equal(await widget.textContent('#net-kind'), 'Wi-Fi');
      await widget.locator('#bar').screenshot({ path: path.join(artifacts, 'barra-conexion.png') });
      // Calidad según la latencia: 150 ms amarillo, 400 ms rojo, sin red rojo.
      const quality = net => widget.evaluate(value => { window.__q = value; }, net).then(() => app.evaluate((_, value) => global.lumaTestWidget.update({ network: value }), net)).then(() => widget.getAttribute('#net-icon', 'data-quality'));
      assert.equal(await quality({ kind: 'wifi', signal: 80, ping: 150, down: 1, up: 1 }), 'fair');
      assert.equal(await quality({ kind: 'ethernet', ping: 400, down: 1, up: 1 }), 'bad');
      assert.equal(await widget.evaluate(() => document.getElementById('net-icon').classList.contains('is-wired')), true, 'Icono de cable');
      assert.equal(await quality({ kind: 'none' }), 'bad');
      await app.evaluate(() => global.lumaTestWidget.update({ network: { kind: 'wifi', signal: 92, ping: 4, down: 1.2, up: 0.08 } })); }

    // Fondo adaptativo: se lee solo la pantalla real detrás de la barra (claro, oscuro o mixto)…
    await waitFor(async () => ['light', 'dark', 'mixed'].includes(await widget.evaluate(() => document.getElementById('stage').dataset.backdrop)), 'fondo leído automáticamente', 10000);
    // …y cada modo cambia el fondo y el color de las letras.
    const look = () => widget.evaluate(() => { const bar = getComputedStyle(document.getElementById('bar')); return { bg: bar.backgroundColor, text: getComputedStyle(document.getElementById('net-down')).color }; });
    const alpha = color => { const m = color.match(/rgba?\(([^)]+)\)/)[1].split(',').map(Number); return m.length > 3 ? m[3] : 1; };
    const lightness = color => { const [r, g, b] = color.match(/rgba?\(([^)]+)\)/)[1].split(',').map(Number); return (r + g + b) / 3; };
    cursor(info.display.x + 700, info.display.y + 300); // sin el mouse encima de la barra
    for (const mode of ['light', 'dark', 'mixed']) {
      await app.evaluate((_, value) => global.lumaTestWidget.forceBackdrop(value), mode);
      await waitFor(async () => (await widget.evaluate(() => document.getElementById('stage').dataset.backdrop)) === mode, 'modo ' + mode);
      await widget.waitForTimeout(600);
      const { bg, text } = await look();
      if (mode === 'mixed') assert.ok(Math.abs(alpha(bg) - 0.7) < 0.02 && lightness(bg) < 40, 'Fondo oscuro al 70 % ' + bg);
      else assert.ok(alpha(bg) < 0.02, 'Sin fondo sobre ' + mode + ' ' + bg);
      assert.ok(mode === 'light' ? lightness(text) < 60 : lightness(text) > 200, 'Letras legibles en ' + mode + ' ' + text);
      await widget.locator('#bar').screenshot({ path: path.join(artifacts, 'barra-fondo-' + mode + '.png') });
    }

    const stageHasNow = name => widget.evaluate(n => document.getElementById('stage').classList.contains(n), name);
    // Clic: la ventana crece y las burbujas aparecen animadas.
    await widget.click('#bar');
    await waitFor(async () => near((await widgetInfo(app)).bounds.height, 320), 'ventana expandida');
    await widget.waitForTimeout(800);
    assert.equal(await widget.getAttribute('#bar', 'aria-expanded'), 'true');
    // Atribución obligatoria de OpenWeather visible con las herramientas abiertas.
    await waitFor(async () => (await widget.evaluate(() => { const c = document.getElementById('weather-credit'); return !c.hidden && getComputedStyle(c).opacity === '1' && c.textContent; })) === 'Weather data provided by OpenWeather', 'atribución de OpenWeather');
    // Clic izquierdo: Inicio (principal) y herramientas (Transmitir y VPN); la configuración va con el clic derecho.
    assert.equal((await widget.textContent('#tool-home .bubble-label')).trim(), 'Inicio');
    for (const id of ['tool-cast', 'tool-net', 'tool-home', 'tool-vpn']) {
      assert.equal(await widget.evaluate(selector => getComputedStyle(document.getElementById(selector)).opacity, id), '1', id);
    }
    for (const id of ['tool-menu', 'tool-theme', 'tool-update', 'tool-weather']) assert.equal(await widget.isVisible('#' + id), false, id + ' solo con clic derecho');
    assert.equal(await widget.textContent('#tool-cast-label'), 'Transmitir pantalla');
    // «VPN», o «Desconectar VPN» (en verde) si este equipo tiene la VPN conectada durante la prueba.
    const vpnOn = await widget.evaluate(() => document.getElementById('tool-vpn').classList.contains('is-on'));
    assert.equal((await widget.textContent('#tool-vpn .bubble-label')).trim(), vpnOn ? 'Desconectar VPN' : 'Conectar VPN', 'La burbuja «Ventana» ahora es VPN');
    await widget.screenshot({ path: path.join(artifacts, 'burbujas-oscuro.png') });
    // Clic derecho: tema, actualizaciones, clima e «Ir a LumaCast».
    await widget.click('#bar', { button: 'right' });
    await waitFor(async () => (await stageHasNow('open')) && (await stageHasNow('bloom')) && near((await widgetInfo(app)).bounds.height, 320), 'menú de configuración abierto ' + await widget.evaluate(() => document.getElementById('stage').className));
    await widget.waitForTimeout(900);
    for (const id of ['tool-theme', 'tool-update', 'tool-weather', 'tool-menu']) assert.equal(await widget.isVisible('#' + id), true, id);
    assert.equal(await widget.isVisible('#tool-cast'), false);
    assert.equal((await widget.textContent('#tool-menu .bubble-label')).trim(), 'Ir a LumaCast');
    assert.equal(await widget.textContent('#tool-theme-label'), 'Tema claro');
    // Separadas por igual y enteras dentro de la ventana.
    const spots = await widget.evaluate(() => ['tool-theme', 'tool-update', 'tool-weather', 'tool-menu'].map(id => { const r = document.getElementById(id).querySelector('.bubble-face').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }));
    for (let i = 1; i < spots.length; i++) assert.ok(Math.hypot(spots[i].x - spots[i - 1].x, spots[i].y - spots[i - 1].y) >= 50, 'Burbujas separadas ' + JSON.stringify(spots));
    for (const s of spots) assert.ok(s.top >= 0 && s.bottom <= 320 && s.left >= 0 && s.right <= 320, 'Burbuja entera ' + JSON.stringify(s));

    // Tema desde la burbuja: cambia la barra y la ventana principal.
    await widget.click('#tool-theme');
    await waitFor(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', 'tema en la app');
    assert.equal(await widget.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(await widget.textContent('#tool-theme-label'), 'Tema oscuro');
    await widget.waitForTimeout(500);
    await widget.screenshot({ path: path.join(artifacts, 'burbujas-claro.png') });

    // Escape cierra las burbujas y la ventana vuelve al tamaño de barra.
    await widget.keyboard.press('Escape');
    await waitFor(async () => near((await widgetInfo(app)).bounds.height, 40), 'barra contraída');
    assert.equal(await widget.getAttribute('#bar', 'aria-expanded'), 'false');

    // «Ir a LumaCast» (clic derecho) abre el menú principal de LumaCast y oculta la barra.
    await widget.click('#bar', { button: 'right' });
    await waitFor(async () => near((await widgetInfo(app)).bounds.height, 320), 'expandida otra vez');
    await widget.waitForTimeout(600);
    await widget.click('#tool-menu');
    await waitFor(async () => (await mainState(app)).visible, 'app visible');
    await waitFor(async () => !(await widgetInfo(app)).visible, 'barra oculta');

    // «Inicio» abre LumaCast en su pantalla de inicio.
    await page.click('#window-minimize');
    await waitFor(async () => (await widgetInfo(app))?.visible, 'barra visible para Inicio');
    await page.evaluate(() => openLab());
    await widget.click('#bar');
    await waitFor(async () => near((await widgetInfo(app)).bounds.height, 320), 'expandida para Inicio');
    await widget.waitForTimeout(600);
    await widget.click('#tool-home');
    await waitFor(async () => (await mainState(app)).visible, 'app visible en Inicio');
    await page.waitForSelector('#home:not([hidden])');

    // «Transmitir» abre la app en el selector de contenido.
    await page.click('#window-minimize');
    await waitFor(async () => (await widgetInfo(app))?.visible, 'barra visible otra vez');
    await widget.click('#bar');
    await waitFor(async () => near((await widgetInfo(app)).bounds.height, 320), 'expandida para transmitir');
    await widget.waitForTimeout(600);
    await widget.click('#tool-cast');
    await waitFor(async () => (await mainState(app)).visible, 'app visible para transmitir');
    await page.waitForSelector('#picker:not([hidden])');
    // La X no cierra la app: vuelve a la barra flotante.
    await page.click('#window-close');
    await waitFor(async () => (await widgetInfo(app))?.visible, 'barra tras la X');
    assert.equal((await mainState(app)).visible, false);
    assert.equal(app.process().exitCode, null, 'LumaCast sigue funcionando');

    // Doble clic sobre la barra: abre LumaCast sin dejar las burbujas abiertas.
    await widget.dblclick('#bar');
    await waitFor(async () => (await mainState(app)).visible, 'doble clic abre la app');
    await waitFor(async () => !(await widgetInfo(app)).visible, 'barra oculta tras doble clic');

    // Arrastre con el cursor real: la barra sigue al cursor, se recuerda y se mantiene en pantalla.
    await page.click('#window-close');
    await waitFor(async () => (await widgetInfo(app))?.visible, 'barra para arrastrar');
    const saved = cursorNow();
    const stageHas = name => widget.evaluate(n => document.getElementById('stage').classList.contains(n), name);
    // Mantener el clic sobre el pingüino y mover: se activa el arrastre desde la propia barra.
    const pressAndDrag = async () => { await widget.mouse.move(20, 22); await widget.mouse.down(); await widget.mouse.move(34, 24, { steps: 3 }); };
    // Soltar: el cursor real que se mueve sobre la barra reinicia el botón simulado; si el
    // pointerup simulado no llega, se envía directamente a la barra (mismo camino que al soltar).
    const release = async () => {
      await widget.mouse.up();
      await widget.waitForTimeout(150);
      if (await stageHas('dragging')) await widget.evaluate(() => document.getElementById('bar').dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true })));
    };
    try {
      const area = (await widgetInfo(app)).work;
      assert.equal(await widget.locator('#logo .peng.is-penguin').count(), 1, 'Pingüino en el icono redondo');
      // El avatar elegido en el inicio aparece también en la barra (misma sincronización que el tema).
      await page.evaluate(() => LumaAvatar.set({ character: 'robot', color: 'ocean' }));
      await waitFor(async () => (await widget.evaluate(() => document.getElementById('logo').dataset.avatar)) === 'robot', 'avatar Brote en la barra');
      assert.equal(await widget.evaluate(() => document.getElementById('logo').dataset.color), 'ocean');
      assert.equal(await widget.evaluate(() => getComputedStyle(document.querySelector('#logo .robo')).display !== 'none' && getComputedStyle(document.querySelector('#logo .peng.is-penguin')).display === 'none'), true);
      await widget.locator('#logo').screenshot({ path: path.join(artifacts, 'barra-avatar-brote.png') });
      await page.evaluate(() => LumaAvatar.set({ character: 'penguin', color: 'lava' }));
      await waitFor(async () => (await widget.evaluate(() => document.getElementById('logo').dataset.avatar)) === 'penguin', 'pingüino de vuelta');
      assert.equal(await widget.evaluate(() => getComputedStyle(document.getElementById('logo')).borderRadius), '50%');
      cursor(area.x + 200, area.y + area.height - 120);
      await pressAndDrag();
      await waitFor(() => stageHas('dragging'), 'arrastre iniciado');
      // Al arrastrar se vuelve un círculo con el avatar: sin red ni clima, ventana cuadrada pequeña.
      await waitFor(async () => near((await widgetInfo(app)).bounds.width, 60) && near((await widgetInfo(app)).bounds.height, 60), 'círculo de arrastre');
      assert.equal(await widget.evaluate(() => getComputedStyle(document.getElementById('bar')).borderRadius), '50%', 'Círculo');
      assert.equal(await widget.isVisible('#net-ping'), false, 'Solo el avatar en el círculo');
      // Pingüino animado al moverlo: ojos emocionados, aletas en movimiento e inclinación según la dirección.
      assert.equal(await widget.evaluate(() => getComputedStyle(document.querySelector('.eyes-excited')).display), 'inline');
      assert.equal(await widget.evaluate(() => getComputedStyle(document.querySelector('.eyes-happy')).display), 'none');
      assert.notEqual(await widget.evaluate(() => getComputedStyle(document.querySelector('.pf-l')).animationName), 'none', 'Aletea');
      // La inclinación se registra en la página mientras se mueve (mover el cursor con PowerShell
      // tarda; leerla después de cada paso dependía de lo cargado que estuviera el equipo).
      await widget.evaluate(() => {
        window.maxTilt = 0; const stage = document.getElementById('stage');
        window.tiltWatch = new MutationObserver(() => { window.maxTilt = Math.max(window.maxTilt, Math.abs(parseFloat(stage.style.getPropertyValue('--tilt')) || 0)); });
        window.tiltWatch.observe(stage, { attributes: true, attributeFilter: ['style'] });
      });
      for (let i = 1; i <= 8; i++) { cursor(area.x + 200 + i * 60, area.y + area.height - 140); await widget.waitForTimeout(45); }
      const maxTilt = await widget.evaluate(() => { window.tiltWatch.disconnect(); return window.maxTilt; });
      assert.ok(maxTilt >= 4, 'Se inclina al moverlo: ' + maxTilt);
      // Con escalado de Windows (125 %, 150 %) mover la ventana no debe agrandarla.
      const after = (await widgetInfo(app)).bounds;
      assert.ok(near(after.width, 60) && near(after.height, 60), 'El círculo no crece al moverlo ' + JSON.stringify(after));
      assert.ok(parseFloat(await widget.evaluate(() => document.getElementById('stage').style.getPropertyValue('--stretch'))) > 1, 'El círculo se estira con el movimiento');
      await widget.screenshot({ path: path.join(artifacts, 'pinguino-arrastre.png') });
      cursor(Math.round(area.x + area.width / 2), Math.round(area.y + area.height / 2));
      await widget.waitForTimeout(250);
      const moved = await app.evaluate(({ BrowserWindow, screen }) => { const w = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/widget.html')); const p = screen.getCursorScreenPoint(); const [x, y] = w.getPosition(); return { x, y, cx: p.x, cy: p.y }; });
      assert.ok(Math.abs(moved.x - (moved.cx - 30)) <= 2 && Math.abs(moved.y - (moved.cy - 30)) <= 2, 'El círculo sigue al cursor, centrado ' + JSON.stringify(moved));
      // Cerca del borde superior (sin tocarlo): queda en pantalla y las burbujas se abren hacia abajo.
      cursor(area.x + 300, area.y + 22 + 90);
      await widget.waitForTimeout(250);
      await release();
      await waitFor(async () => !(await stageHas('dragging')), 'arrastre terminado');
      assert.equal(await stageHas('docked'), false, 'No se fija lejos del borde');
      // Fuera de la barra de tareas queda solo el avatar en su círculo, donde se soltó.
      await waitFor(async () => near((await widgetInfo(app)).bounds.width, 60) && await stageHas('floating'), 'solo el avatar al soltar lejos de la barra de tareas');
      const orbEnd = (await widgetInfo(app)).bounds;
      assert.ok(Math.abs(orbEnd.x + 30 - (area.x + 300)) <= 2 && Math.abs(orbEnd.y + 30 - (area.y + 112)) <= 2, 'El avatar queda donde se soltó ' + JSON.stringify(orbEnd));
      assert.equal(await widget.evaluate(() => getComputedStyle(document.querySelector('.bar .weather')).display), 'none', 'Sin clima ni red a los costados');
      const end = { x: area.x + 300 - 22, y: area.y + 112 - 20 }; // AVATAR_X: el avatar está a 22 px del borde de la barra
      const file = JSON.parse(await fsp.readFile(path.join(temp, 'widget-position.json'), 'utf8'));
      assert.deepEqual(file, { x: end.x, y: end.y, docked: false }, 'Posición recordada');
      // La mirada sigue al mouse: cursor a la derecha del avatar → ojos hacia la derecha.
      cursor(orbEnd.x + 30 + 200, orbEnd.y + 30);
      await waitFor(async () => parseFloat(await widget.evaluate(() => document.getElementById('stage').style.getPropertyValue('--look-x'))) > 0.5, 'ojos hacia la derecha');
      cursor(orbEnd.x + 30 - 200, orbEnd.y + 30);
      await waitFor(async () => parseFloat(await widget.evaluate(() => document.getElementById('stage').style.getPropertyValue('--look-x'))) < -0.5, 'ojos hacia la izquierda');
      await widget.waitForTimeout(500);
      await widget.click('#bar');
      await waitFor(async () => near((await widgetInfo(app)).bounds.height, 320), 'expandida bajo el avatar');
      // Cerca del borde superior: el avatar no se mueve y las burbujas se abren hacia abajo y los lados.
      {
        const menuNow = (await widgetInfo(app)).bounds;
        const avatar = await widget.evaluate(() => { const r = document.getElementById('logo').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
        assert.ok(Math.abs(menuNow.y + avatar.y - (end.y + 20)) <= 3, 'El avatar no se mueve al abrir ' + JSON.stringify({ menuNow, avatar, end }));
        const below = await widget.evaluate(y => [...document.querySelectorAll('.bubble:not(.off-set):not(.bubble-add) .bubble-face')].filter(n => n.getBoundingClientRect().y + 22 > y + 10).length, avatar.y);
        assert.ok(below >= 2, 'Burbujas bajo el avatar: ' + below);
      }
      await widget.waitForTimeout(700);
      await widget.screenshot({ path: path.join(artifacts, 'burbujas-abajo.png') });
      // Con el menú de burbujas abierto también se puede arrastrar: se mueve todo y sigue abierto.
      {
        const logo = await widget.evaluate(() => { const r = document.getElementById('logo').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
        await widget.mouse.move(logo.x, logo.y); await widget.mouse.down(); await widget.mouse.move(logo.x + 14, logo.y + 4, { steps: 3 });
        await waitFor(() => stageHas('menu-drag'), 'arrastre con el menú abierto');
        assert.equal(await stageHas('open'), true, 'El menú sigue abierto al arrastrar');
        const before = (await widgetInfo(app)).bounds;
        const [cx, cy] = cursorNow();
        cursor(cx + 120, cy + 140);
        await widget.waitForTimeout(300);
        const moved = (await widgetInfo(app)).bounds;
        assert.ok(near(moved.height, 320) && Math.abs(moved.x - before.x - 120) <= 4, 'El menú se mueve junto al avatar ' + JSON.stringify({ before, moved }));
        await widget.mouse.up();
        await widget.waitForTimeout(150);
        if (await stageHas('menu-drag')) await widget.evaluate(() => document.getElementById('bar').dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true })));
        await waitFor(async () => !(await stageHas('menu-drag')), 'arrastre del menú terminado');
        assert.equal(await stageHas('open'), true, 'Sigue abierto al soltar');
        await widget.keyboard.press('Escape');
        await waitFor(async () => !(await stageHas('open')) && near((await widgetInfo(app)).bounds.height, 60), 'contraída (círculo)');
      }

      // Al borde superior: aviso mientras se arrastra y, al soltar, menú horizontal fijado arriba.
      await pressAndDrag();
      await waitFor(() => stageHas('dragging'), 'arrastre hacia arriba');
      cursor(area.x + 260, (await widgetInfo(app)).display.y + 5);
      await waitFor(() => stageHas('near-top'), 'aviso de borde superior');
      await widget.waitForTimeout(250);
      assert.equal(await widget.evaluate(() => getComputedStyle(document.getElementById('bar'), '::before').animationName), 'orb-ring', 'Anillo latiendo en la zona superior');
      await widget.screenshot({ path: path.join(artifacts, 'circulo-arriba.png') });
      await release();
      await waitFor(() => stageHas('docked'), 'menú fijado arriba');
      const dock = await widgetInfo(app);
      const expectedX = Math.max(dock.display.x, Math.min(area.x + 260 - dock.bounds.width / 2, dock.display.x + dock.display.width - dock.bounds.width));
      assert.ok(Math.abs(dock.bounds.x - expectedX) <= 2, 'Menú centrado donde se soltó ' + dock.bounds.x + ' ~ ' + expectedX);
      assert.ok(near(dock.bounds.height, 48), 'Alto del menú ' + dock.bounds.height);
      assert.ok(dock.bounds.width === 840 || dock.bounds.width === 500, 'Ancho del menú ' + dock.bounds.width);
      assert.ok(near(dock.bounds.y, dock.display.y + 4), 'Pegado al borde superior');
      assert.equal(dock.bounds.height, 48, 'Alto exacto (sin el píxel de más del escalado)');
      assert.deepEqual(JSON.parse(await fsp.readFile(path.join(temp, 'widget-position.json'), 'utf8')).docked, true, 'Modo fijado recordado');
      await widget.waitForTimeout(700);
      // Herramientas en fila horizontal y visibles sin abrir burbujas; al final, puntos y Editar.
      const row = await widget.evaluate(() => ['tool-cast', 'tool-vpn', 'tool-menu', 'tool-theme', 'tool-update', 'dock-more', 'dock-edit'].map(id => { const r = document.getElementById(id).getBoundingClientRect(); return { id, x: r.x, y: r.y + r.height / 2, w: r.width, right: r.right }; }));
      for (let i = 1; i < row.length; i++) {
        assert.ok(row[i].x >= row[i - 1].right - 1, 'Orden horizontal ' + row[i].id);
        assert.ok(Math.abs(row[i].y - row[0].y) <= 2, 'Misma fila ' + row[i].id);
      }
      assert.ok(row.at(-1).right <= dock.bounds.width, 'Todo cabe en el menú');
      assert.equal(await widget.isVisible('#tool-menu'), true);
      assert.equal(await widget.evaluate(() => getComputedStyle(document.querySelector('#tool-vpn .bubble-label')).opacity), '1', 'Nombres visibles al fijar');
      assert.equal(await widget.textContent('#dock-edit-label'), 'Editar');
      await widget.screenshot({ path: path.join(artifacts, 'menu-horizontal.png') });
      // Clic en la barra fijada no abre burbujas.
      await widget.click('#net-ping');
      await widget.waitForTimeout(400);
      assert.ok(near((await widgetInfo(app)).bounds.height, 48), 'Sigue como menú horizontal');
      // Editar: modo edición con espacio para añadir herramientas; puntos sin acción.
      await widget.click('#dock-edit');
      assert.equal(await widget.textContent('#dock-edit-label'), 'Listo');
      assert.equal(await widget.isVisible('#tool-add'), true, 'Espacio para añadir herramientas');
      await widget.screenshot({ path: path.join(artifacts, 'menu-horizontal-editar.png') });
      await widget.click('#dock-edit');
      assert.equal(await widget.isVisible('#tool-add'), false);
      await widget.click('#dock-more');
      assert.equal((await mainState(app)).visible, false, 'Los puntos no hacen nada por ahora');
      // Herramienta desde el menú fijado: Menú abre LumaCast.
      await widget.click('#tool-menu');
      await waitFor(async () => (await mainState(app)).visible, 'Menú abre LumaCast');
      await page.click('#window-minimize');
      await waitFor(async () => (await widgetInfo(app))?.visible, 'menú horizontal de nuevo');
      assert.ok(near((await widgetInfo(app)).bounds.height, 48), 'Vuelve fijado arriba');
      // Mover el menú fijado por el borde superior: al otro extremo y luego al centro.
      const display = (await widgetInfo(app)).display;
      for (const [label, targetX, check] of [
        ['extremo derecho', display.x + display.width - 6, b => near(b.x + b.width, display.x + display.width)],
        ['extremo izquierdo', display.x + 6, b => near(b.x, display.x)],
        ['centro', display.x + Math.round(display.width / 2), b => Math.abs(b.x + b.width / 2 - (display.x + display.width / 2)) <= 2]
      ]) {
        await widget.waitForTimeout(400);
        await pressAndDrag();
        await waitFor(async () => near((await widgetInfo(app)).bounds.width, 60), 'círculo desde el menú fijado');
        cursor(targetX, display.y + 20);
        await widget.waitForTimeout(250);
        await release();
        await waitFor(async () => (await stageHas('docked')) && near((await widgetInfo(app)).bounds.height, 48), 'fijado en ' + label);
        assert.ok(check((await widgetInfo(app)).bounds), 'Menú en ' + label + ' ' + JSON.stringify((await widgetInfo(app)).bounds));
      }
      await widget.screenshot({ path: path.join(artifacts, 'menu-horizontal-centro.png') });
      // Arrastrar desde el menú fijado hacia abajo: vuelve a ser la barra compacta.
      await widget.waitForTimeout(400);
      await pressAndDrag();
      await waitFor(async () => near((await widgetInfo(app)).bounds.height, 60), 'círculo al despegarla');
      cursor(area.x + 400, area.y + area.height - 200);
      await widget.waitForTimeout(250);
      await release();
      await waitFor(async () => !(await stageHas('docked')) && !(await stageHas('dragging')), 'despegada');
      assert.ok(near((await widgetInfo(app)).bounds.width, 60), 'Lejos de la barra de tareas: solo el avatar');
      // Soltarla en el borde inferior: queda completa dentro de la barra de tareas.
      await widget.waitForTimeout(400);
      await pressAndDrag();
      await waitFor(async () => near((await widgetInfo(app)).bounds.width, 60), 'círculo hacia abajo');
      const screenBottom = (await widgetInfo(app)).display;
      cursor(area.x + 500, screenBottom.y + screenBottom.height - 2);
      await widget.waitForTimeout(250);
      await release();
      await waitFor(async () => !(await stageHas('dragging')) && near((await widgetInfo(app)).bounds.width, 196), 'soltada abajo');
      const bottomBar = (await widgetInfo(app)).bounds;
      assert.ok(bottomBar.y + bottomBar.height <= screenBottom.y + screenBottom.height && bottomBar.y >= area.y + area.height - 1, 'Abajo por completo, dentro de la barra de tareas ' + JSON.stringify(bottomBar));
    } finally { cursor(saved[0], saved[1]); }
    console.log('OK barra flotante (fondo adaptativo claro/oscuro/mixto, X, doble clic, círculo con el avatar al arrastrar, menú arriba centrado donde se suelta y movible a ambos extremos, avatar sincronizado, arrastre recordado, burbujas hacia abajo, menú horizontal arriba con puntos y Editar): aparece al minimizar sobre la barra de tareas, red y clima en vivo, burbujas animadas, tema sincronizado, Escape, Menú y Transmitir abren LumaCast.');
  } finally {
    await app?.close().catch(() => {});
    await fsp.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exit(1); });
