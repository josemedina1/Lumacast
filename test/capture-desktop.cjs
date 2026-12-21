// Captura de pantalla: desde su botón LumaCast se aparta, se elige la zona (rectángulo, círculo,
// libre o pantalla completa), se destaca con recuadros y se copia o guarda (PNG, JPG o WEBP). El
// círculo y el contorno libre quedan con fondo transparente en PNG. Al cerrar, LumaCast vuelve.
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, label, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await sleep(80); }
  throw new Error('Tiempo agotado: ' + label);
}

(async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumacast-capture-'));
  const shots = path.join(temp, 'capturas'); await fsp.mkdir(shots);
  await fsp.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  let app;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_CAPTURE_DIR: shots } });
    const page = await app.firstWindow(); page.setDefaultTimeout(15000);
    await page.waitForSelector('#choose-send:enabled');
    assert.match(await page.textContent('#home-capture'), /AltGr \+ S/);
    const files = async () => (await fsp.readdir(shots)).sort();
    // Lee una imagen guardada: tamaño y transparencia de una esquina y del centro.
    const inspect = file => app.evaluate(({ nativeImage }, f) => {
      const image = nativeImage.createFromPath(f), { width, height } = image.getSize(), bitmap = image.toBitmap();
      const alpha = (x, y) => bitmap[(y * width + x) * 4 + 3];
      return { width, height, corner: alpha(0, 0), center: alpha(Math.floor(width / 2), Math.floor(height / 2)) };
    }, path.join(shots, file));
    const open = async start => {
      const opened = app.waitForEvent('window', { predicate: item => item.url().endsWith('/capture.html') });
      await start();
      const overlay = await opened; await overlay.waitForLoadState('domcontentloaded');
      await overlay.waitForFunction(() => window.lumaCaptureState?.().scale > 0);
      return overlay;
    };
    const closed = overlay => new Promise(resolve => overlay.on('close', resolve));
    const drag = async (overlay, points) => {
      await overlay.mouse.move(...points[0]); await overlay.mouse.down();
      for (const point of points.slice(1)) await overlay.mouse.move(...point, { steps: 6 });
      await overlay.mouse.up();
    };

    // 1) Rectángulo desde el botón: LumaCast se aparta; se agranda con una agarradera, se destaca y se guarda en PNG.
    let overlay = await open(() => page.click('#home-capture'));
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/index.html')).isVisible()), false, 'LumaCast se aparta');
    assert.equal(await overlay.isVisible('#tools'), false, 'sin zona, sin barra de acciones');
    await drag(overlay, [[100, 120], [300, 260]]);
    let state = await overlay.evaluate(() => window.lumaCaptureState());
    assert.deepEqual([state.sel.kind, state.sel.x, state.sel.y, state.sel.w, state.sel.h], ['rect', 100, 120, 200, 140]);
    await drag(overlay, [[300, 260], [340, 300]]); // agarradera inferior derecha
    state = await overlay.evaluate(() => window.lumaCaptureState());
    assert.deepEqual([state.sel.w, state.sel.h], [240, 180], 'cambia el tamaño arrastrando la agarradera');
    await drag(overlay, [[200, 200], [220, 210]]); // mover la zona
    state = await overlay.evaluate(() => window.lumaCaptureState());
    assert.deepEqual([state.sel.x, state.sel.y], [120, 130], 'se mueve arrastrando por dentro');
    assert.ok(await overlay.isVisible('#tools'));
    await overlay.click('.c-yellow');
    await drag(overlay, [[150, 160], [220, 220]]);
    assert.equal((await overlay.evaluate(() => window.lumaCaptureState())).marks, 1, 'recuadro de color');
    await overlay.screenshot({ path: path.join(root, 'artifacts', 'captura-rectangulo.png') });
    let gone = closed(overlay);
    await overlay.click('#save'); await gone;
    let list = await files(); assert.equal(list.length, 1); assert.match(list[0], /^Captura \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.png$/);
    let info = await inspect(list[0]);
    assert.deepEqual([info.width, info.height], [Math.round(240 * state.scale), Math.round(180 * state.scale)]);
    assert.equal(info.corner, 255, 'rectángulo sin transparencia');
    await waitFor(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().endsWith('/index.html')).isVisible()), 'LumaCast vuelve al cerrar');

    // 2) Círculo (siempre redondo) en PNG: fuera del círculo, transparente.
    const shortcut = () => app.evaluate(() => { void global.lumaTestCapture.start(); });
    overlay = await open(shortcut);
    await overlay.click('[data-mode="circle"]');
    await drag(overlay, [[400, 200], [520, 260]]);
    state = await overlay.evaluate(() => window.lumaCaptureState());
    assert.equal(state.sel.kind, 'circle'); assert.equal(state.sel.w, state.sel.h, 'círculo redondo');
    await overlay.selectOption('#format', 'jpg');
    assert.match(await overlay.textContent('#note'), /JPG no guarda transparencia/);
    await overlay.selectOption('#format', 'png');
    gone = closed(overlay); await overlay.keyboard.press('Control+S'); await gone;
    list = await files(); info = await inspect(list.at(-1));
    assert.equal(info.corner, 0, 'fuera del círculo transparente'); assert.equal(info.center, 255);

    // 3) Libre: se dibuja el contorno; se guarda en WEBP (el formato elegido la vez anterior era PNG).
    overlay = await open(shortcut);
    assert.equal(await overlay.inputValue('#format'), 'png', 'recuerda el último formato');
    await overlay.keyboard.press('l');
    await drag(overlay, [[600, 300], [760, 320], [700, 460], [620, 420], [600, 300]]);
    state = await overlay.evaluate(() => window.lumaCaptureState());
    assert.equal(state.sel.kind, 'free'); assert.ok(state.sel.w > 140 && state.sel.h > 140);
    await overlay.screenshot({ path: path.join(root, 'artifacts', 'captura-libre.png') });
    await overlay.selectOption('#format', 'webp');
    gone = closed(overlay); await overlay.click('#save'); await gone;
    list = await files(); assert.match(list.at(-1), /\.webp$/);
    const webp = await fsp.readFile(path.join(shots, list.at(-1)));
    assert.equal(webp.subarray(8, 12).toString(), 'WEBP');

    // 4) Pantalla completa en JPG: del tamaño real de la pantalla.
    overlay = await open(shortcut);
    await overlay.click('[data-mode="full"]');
    await overlay.selectOption('#format', 'jpg');
    gone = closed(overlay); await overlay.click('#save'); await gone;
    list = await files(); assert.match(list.at(-1), /\.jpg$/);
    info = await inspect(list.at(-1));
    const display = await app.evaluate(({ screen }) => { const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()); return { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) }; });
    assert.deepEqual([info.width, info.height], [display.width, display.height]);

    // 5) Copiar al portapapeles y Esc para salir sin guardar (el portapapeles del usuario se repone).
    await app.evaluate(async ({ clipboard }) => { global.savedClipboard = await clipboard.read().catch(() => []); });
    overlay = await open(shortcut);
    await drag(overlay, [[50, 50], [150, 110]]);
    gone = closed(overlay); await overlay.click('#copy'); await gone;
    const copied = await app.evaluate(async ({ clipboard, nativeImage }) => { const [item] = await clipboard.read(); const blob = await item.getType('image/png'); return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize(); });
    assert.deepEqual([copied.width, copied.height], [Math.round(100 * state.scale), Math.round(60 * state.scale)]);
    await app.evaluate(async ({ clipboard }) => { if (global.savedClipboard?.length) await clipboard.write(global.savedClipboard).catch(() => {}); });
    overlay = await open(shortcut);
    gone = closed(overlay); await overlay.keyboard.press('Escape').catch(() => {}); await gone; // se cierra entre el keydown y el keyup
    assert.equal((await files()).length, 4, 'Esc no guarda nada');
    console.log('OK captura: rectángulo con agarraderas y recuadro, círculo transparente, libre en WEBP, pantalla completa en JPG, copiar y Esc');
  } finally {
    if (app) await app.close().catch(() => {});
    await fsp.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
