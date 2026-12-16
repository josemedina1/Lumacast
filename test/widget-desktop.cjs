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
    assert.ok(near(info.bounds.height, 44), 'Alto de barra ' + info.bounds.height);
    const taskbar = info.display.y + info.display.height - (info.work.y + info.work.height);
    if (taskbar >= 36) assert.ok(info.bounds.y >= info.work.y + info.work.height - 1, 'Dentro de la barra de tareas');

    // Red y clima en vivo (datos fijos en modo prueba).
    await waitFor(async () => (await widget.textContent('#net-ping')) === '4 ms', 'latencia');
    assert.equal(await widget.textContent('#net-down'), '↓ 1.2 MB/s');
    assert.match(await widget.textContent('#net-detail'), /↑ 0\.08 MB\/s · Wi-Fi 92%/);
    assert.equal(await widget.textContent('#weather-temp'), '21°');
    assert.equal(await widget.textContent('#weather-text'), 'Despejado');
    assert.equal(await widget.textContent('#weather-city'), 'Santiago');
    await widget.locator('#bar').screenshot({ path: path.join(artifacts, 'barra-flotante.png') });

    // Clic: la ventana crece y las burbujas aparecen animadas.
    await widget.click('#bar');
    await waitFor(async () => near((await widgetInfo(app)).bounds.height, 268), 'ventana expandida');
    await widget.waitForTimeout(800);
    assert.equal(await widget.getAttribute('#bar', 'aria-expanded'), 'true');
    for (const id of ['tool-cast', 'tool-switch', 'tool-menu', 'tool-theme', 'tool-update']) {
      assert.equal(await widget.evaluate(selector => getComputedStyle(document.getElementById(selector)).opacity, id), '1', id);
    }
    assert.equal(await widget.textContent('#tool-cast-label'), 'Transmitir');
    assert.equal(await widget.isDisabled('#tool-switch'), true, 'Cambiar ventana solo durante una transmisión');
    assert.equal(await widget.textContent('#tool-theme-label'), 'Tema claro');
    await widget.screenshot({ path: path.join(artifacts, 'burbujas-oscuro.png') });

    // Tema desde la burbuja: cambia la barra y la ventana principal.
    await widget.click('#tool-theme');
    await waitFor(async () => (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light', 'tema en la app');
    assert.equal(await widget.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(await widget.textContent('#tool-theme-label'), 'Tema oscuro');
    await widget.waitForTimeout(500);
    await widget.screenshot({ path: path.join(artifacts, 'burbujas-claro.png') });

    // Escape cierra las burbujas y la ventana vuelve al tamaño de barra.
    await widget.keyboard.press('Escape');
    await waitFor(async () => near((await widgetInfo(app)).bounds.height, 44), 'barra contraída');
    assert.equal(await widget.getAttribute('#bar', 'aria-expanded'), 'false');

    // «Menú» abre el menú principal de LumaCast y oculta la barra.
    await widget.click('#bar');
    await waitFor(async () => near((await widgetInfo(app)).bounds.height, 268), 'expandida otra vez');
    await widget.waitForTimeout(600);
    await widget.click('#tool-menu');
    await waitFor(async () => (await mainState(app)).visible, 'app visible');
    await waitFor(async () => !(await widgetInfo(app)).visible, 'barra oculta');

    // «Transmitir» abre la app en el selector de contenido.
    await page.click('#window-minimize');
    await waitFor(async () => (await widgetInfo(app))?.visible, 'barra visible otra vez');
    await widget.click('#bar');
    await waitFor(async () => near((await widgetInfo(app)).bounds.height, 268), 'expandida para transmitir');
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
    try {
      const area = (await widgetInfo(app)).work;
      await widget.evaluate(() => window.lumaWidget.dragStart({ x: 20, y: 22 }));
      cursor(Math.round((area.x + area.width / 2) * 1), Math.round((area.y + area.height / 2) * 1));
      await widget.waitForTimeout(250);
      const moved = await app.evaluate(({ BrowserWindow, screen }) => { const w = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/widget.html')); const p = screen.getCursorScreenPoint(); const [x, y] = w.getPosition(); return { x, y, cx: p.x, cy: p.y }; });
      assert.ok(near(moved.x, moved.cx - 20) && near(moved.y, moved.cy - 22), 'Sigue al cursor ' + JSON.stringify(moved));
      // Al borde superior: queda dentro de la pantalla y las burbujas se abren hacia abajo.
      cursor(area.x + 300, area.y);
      await widget.waitForTimeout(250);
      const end = await widget.evaluate(() => window.lumaWidget.dragEnd());
      const display = (await widgetInfo(app)).display;
      assert.ok(end.y >= display.y && end.x >= display.x, 'Dentro de la pantalla');
      const file = JSON.parse(await fsp.readFile(path.join(temp, 'widget-position.json'), 'utf8'));
      assert.deepEqual(file, end, 'Posición recordada');
      await widget.click('#bar');
      await waitFor(async () => near((await widgetInfo(app)).bounds.height, 268), 'expandida bajo la barra');
      assert.equal(await widget.evaluate(() => document.getElementById('stage').classList.contains('flip')), true);
      assert.ok(near((await widgetInfo(app)).bounds.y, end.y), 'La barra no se mueve al abrir hacia abajo');
      await widget.waitForTimeout(700);
      await widget.screenshot({ path: path.join(artifacts, 'burbujas-abajo.png') });
      await widget.keyboard.press('Escape');
      await waitFor(async () => near((await widgetInfo(app)).bounds.height, 44), 'contraída arriba');
      assert.ok(near((await widgetInfo(app)).bounds.y, end.y));
    } finally { cursor(saved[0], saved[1]); }
    console.log('OK barra flotante (X, doble clic, arrastre recordado, burbujas hacia abajo): aparece al minimizar sobre la barra de tareas, red y clima en vivo, burbujas animadas, tema sincronizado, Escape, Menú y Transmitir abren LumaCast.');
  } finally {
    await app?.close().catch(() => {});
    await fsp.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exit(1); });
