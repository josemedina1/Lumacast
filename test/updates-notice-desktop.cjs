// La barra flotante avisa «Tienes actualizaciones pendientes» en un globo; el clic abre Actualizaciones S.O.
// La cantidad es simulada: no consulta Windows Update ni mueve el cursor real.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, label, timeout = 12000) { const end = Date.now() + timeout; while (Date.now() < end) { if (await check()) return; await wait(100); } throw new Error('Tiempo agotado: ' + label); }
const info = (app, name) => app.evaluate(({ BrowserWindow, screen }, file) => { const w = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/' + file)); return w ? { visible: w.isVisible(), bounds: w.getBounds(), display: screen.getDisplayMatching(w.getBounds()).bounds } : null; }, name);
async function run(pending, body) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-aviso-'));
  await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  const app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_OSU_PENDING: String(pending) } });
  try { const page = await app.firstWindow(); page.setDefaultTimeout(15000); await page.waitForSelector('#choose-send:enabled'); await body(app, page); }
  finally { await app.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
}
// La punta del globo queda sobre el centro del avatar y el globo completo dentro de la pantalla.
async function checkBalloon(app, shout, file) {
  await waitFor(async () => (await info(app, 'shout.html'))?.visible, 'globo visible'); await wait(450);
  const balloon = await info(app, 'shout.html'), bar = await info(app, 'widget.html'), widget = app.windows().find(w => w.url().endsWith('/widget.html'));
  const logo = await widget.evaluate(() => { const r = document.getElementById('logo').getBoundingClientRect(); return r.x + r.width / 2; });
  const box = await shout.evaluate(() => { const n = document.getElementById('notice'), r = n.getBoundingClientRect(); return { text: n.textContent, x: r.x, right: r.right, y: r.y, bottom: r.bottom, w: innerWidth, h: innerHeight, tail: r.x + parseFloat(getComputedStyle(n, '::after').left), shown: getComputedStyle(n).display, other: getComputedStyle(document.getElementById('shout')).display }; });
  assert.equal(box.text, 'Tienes actualizaciones pendientes'); assert.equal(box.shown, 'block'); assert.equal(box.other, 'none');
  assert.ok(box.x >= 0 && box.right <= box.w && box.y >= 0 && box.bottom <= box.h, 'Texto completo ' + JSON.stringify(box));
  assert.ok(Math.abs(balloon.bounds.x + box.tail - (bar.bounds.x + logo)) <= 4, 'La punta señala al avatar ' + JSON.stringify([balloon.bounds, bar.bounds, box, logo]));
  assert.ok(balloon.bounds.x >= balloon.display.x && balloon.bounds.x + balloon.bounds.width <= balloon.display.x + balloon.display.width + 2, 'Globo dentro de la pantalla ' + JSON.stringify([file, balloon]));
  await shout.screenshot({ path: path.join(root, 'artifacts', file), omitBackground: true });
  await widget.screenshot({ path: path.join(root, 'artifacts', file.replace('.png', '-barra.png')), omitBackground: true });
}
(async () => {
  await fs.mkdir(path.join(root, 'artifacts'), { recursive: true });
  await Promise.all([run(0, async (app, page) => { await page.click('#window-minimize'); await waitFor(async () => (await info(app, 'widget.html'))?.visible, 'barra'); await wait(3000); assert.ok(!(await info(app, 'shout.html'))?.visible, 'Sin pendientes no avisa'); }),
  run(2, async (app, page) => {
    await wait(1200); assert.equal(await info(app, 'shout.html'), null, 'Con LumaCast abierto no aparece');
    await page.click('#window-minimize');
    await waitFor(() => app.windows().some(w => w.url().endsWith('/shout.html')), 'ventana del globo');
    const shout = app.windows().find(w => w.url().endsWith('/shout.html')); const errors = []; shout.on('pageerror', e => errors.push(e.message));
    await checkBalloon(app, shout, 'aviso-actualizaciones.png');
    // Abrir el menú lo oculta y no se superpone.
    await app.evaluate(() => { global.lumaTestWidget.setExpanded(true, 'tools'); }); assert.equal((await info(app, 'shout.html')).visible, false);
    await app.evaluate(() => { global.lumaTestWidget.setExpanded(false); });
    // Avatar flotando en medio y junto al borde derecho.
    for (const [place, file] of [['medio', 'aviso-flotante.png'], ['derecha', 'aviso-derecha.png'], ['arriba', 'aviso-arriba.png']]) {
      await app.evaluate(({ screen }, where) => { const w = global.lumaTestWidget, b = screen.getPrimaryDisplay().bounds; w.hideNotice(); w.bar = { x: where === 'derecha' ? b.x + b.width - 50 : b.x + 500, y: where === 'arriba' ? b.y + 14 : b.y + 300 }; w.place(); }, place);
      await wait(400); assert.equal(await app.evaluate(() => global.lumaTestWidget.showNotice('Tienes actualizaciones pendientes', () => { global.lumaClicked = true; })), true);
      await checkBalloon(app, shout, file);
    }
    await shout.click('#notice'); assert.equal(await app.evaluate(() => global.lumaClicked), true); assert.equal((await info(app, 'shout.html')).visible, false);
    assert.deepEqual(errors, []);
  }),
  run(1, async (app, page) => {
    await page.click('#window-minimize'); await waitFor(async () => (await info(app, 'shout.html'))?.visible, 'globo');
    await waitFor(() => app.windows().some(w => w.url().endsWith('/shout.html')), 'ventana del globo');
    await app.windows().find(w => w.url().endsWith('/shout.html')).click('#notice');
    await page.waitForSelector('#osupdates:visible'); assert.equal((await info(app, 'shout.html')).visible, false);
  })]);
  console.log('OK aviso de actualizaciones: globo sobre el avatar (esquina, flotando, borde derecho y arriba), sin pendientes no aparece, menú lo oculta y el clic abre Actualizaciones S.O.');
})().catch(error => { console.error(error); process.exitCode = 1; });
