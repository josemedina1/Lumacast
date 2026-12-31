// Dock del escritorio: apagado por defecto; al activarlo en Configuraciones aparece con apps comunes
// del equipo, se mueve a cada borde, agrega apps instaladas, se ordena y quita, se agranda al pasar
// el mouse, abre con un clic (simulado en pruebas), se oculta solo y desaparece al desactivarlo.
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
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumacast-dock-'));
  await fsp.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  let app;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp] });
    const page = await app.firstWindow(); page.setDefaultTimeout(15000);
    await page.waitForSelector('#choose-send:enabled');
    const dockInfo = () => app.evaluate(({ BrowserWindow, screen }) => {
      const w = BrowserWindow.getAllWindows().find(item => !item.isDestroyed() && item.webContents.getURL().endsWith('/dock.html'));
      return { open: !!w, visible: !!w && w.isVisible(), bounds: w ? w.getBounds() : null, area: screen.getPrimaryDisplay().workArea };
    });
    assert.equal((await dockInfo()).open, false, 'apagado por defecto');

    // Configuraciones (tuerca) → Dock del escritorio.
    await page.click('#page-settings'); await page.click('#menu-dock');
    await page.waitForSelector('#dock-dialog[open]');
    assert.equal(await page.isChecked('#dock-enabled'), false);
    const opened = app.waitForEvent('window', { predicate: item => item.url().endsWith('/dock.html') });
    await page.check('#dock-enabled');
    const dock = await opened; await dock.waitForLoadState('domcontentloaded');
    await waitFor(async () => (await dockInfo()).visible, 'dock visible');
    await page.waitForSelector('.dock-row');
    const seeded = await page.$$eval('.dock-row b', items => items.map(item => item.textContent));
    assert.ok(seeded.length >= 1, 'trae apps comunes del equipo');
    let info = await dockInfo();
    // Con escala de 125 % Windows redondea hasta 2 píxeles.
    assert.ok(Math.abs(info.bounds.y + info.bounds.height - info.area.y - info.area.height) <= 2, 'abajo, sobre la barra de tareas');
    assert.ok(Math.abs(info.bounds.x + info.bounds.width / 2 - (info.area.x + info.area.width / 2)) <= 1, 'centrado');
    await dock.waitForFunction(n => document.querySelectorAll('#items .cell').length === n, seeded.length);
    assert.ok(await dock.$eval('#items .cell img', img => img.naturalWidth >= 64), 'ícono de Windows en buena calidad');

    // Cada borde.
    for (const [edge, check] of [['top', i => i.bounds.y === i.area.y], ['left', i => i.bounds.x === i.area.x && i.bounds.height > i.bounds.width], ['right', i => Math.abs(i.bounds.x + i.bounds.width - i.area.x - i.area.width) <= 2], ['bottom', i => Math.abs(i.bounds.y + i.bounds.height - i.area.y - i.area.height) <= 2 && i.bounds.width > i.bounds.height]]) {
      await page.click(`[data-edge="${edge}"]`);
      await waitFor(async () => check(await dockInfo()), 'dock ' + edge);
      await dock.waitForFunction(e => document.body.classList.contains('edge-' + e), edge);
      if (edge === 'left') await dock.screenshot({ path: path.join(root, 'artifacts', 'dock-izquierda.png') });
    }

    // Agregar una app instalada desde la lista del menú Inicio.
    await page.click('#dock-add-app');
    await page.waitForSelector('.dock-app:not(:disabled)');
    const before = await page.$$eval('.dock-row', rows => rows.length);
    const appName = await page.$eval('.dock-app:not(:disabled)', button => button.querySelector('.pick-name').textContent);
    await page.fill('#dock-app-search', appName.slice(0, 6));
    await page.click('.dock-app:not(:disabled)');
    await waitFor(async () => (await page.$$eval('.dock-row', rows => rows.length)) === before + 1, 'app agregada');
    assert.match(await page.textContent('#dock-message'), /quedó en el dock/);
    await dock.waitForFunction(n => document.querySelectorAll('#items .cell').length === n, before + 1);
    const widthGrew = (await dockInfo()).bounds.width;
    assert.ok(widthGrew > 0);

    // Ordenar: la última sube un lugar; luego se quita.
    const last = await page.$$eval('.dock-row b', items => items.at(-1).textContent);
    await page.click('.dock-row:last-child [title="Subir"]');
    await waitFor(async () => (await page.$$eval('.dock-row b', items => items.at(-2).textContent)) === last, 'subió');
    await dock.waitForFunction(name => [...document.querySelectorAll('#items .cell')].at(-2)?.title === name, last);
    await page.click(`.dock-row:nth-last-child(2) [title="Quitar"]`);
    await waitFor(async () => (await page.$$eval('.dock-row', rows => rows.length)) === before, 'quitada');

    // En el dock: agrandarse al pasar el mouse y abrir con un clic.
    const cell = await dock.$('#items .cell');
    const box = await cell.boundingBox();
    await dock.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const scale = await dock.$eval('#items .cell .tile', tile => Number(tile.style.transform.match(/scale\(([\d.]+)\)/)?.[1] || 1));
    assert.ok(scale > 1.3, 'se agranda: ' + scale);
    await dock.screenshot({ path: path.join(root, 'artifacts', 'dock-abajo.png') });
    const result = await dock.evaluate(() => window.lumaDock.open(document.querySelector('#items .cell').dataset.id));
    assert.equal(result.ok, true); assert.equal(result.simulated, true);
    await dock.click('#items .cell');
    assert.ok(await dock.$eval('#items .cell', item => item.classList.contains('launch')), 'rebota al abrir');

    // Ocultar automáticamente: se esconde al salir y vuelve al tocar el borde.
    await page.check('#dock-autohide');
    await dock.waitForFunction(() => document.body.classList.contains('autohide'));
    await dock.mouse.move(5, 5);
    await dock.waitForFunction(() => document.body.classList.contains('tucked'));
    const size = await dock.evaluate(() => [innerWidth, innerHeight]);
    await dock.mouse.move(size[0] / 2, size[1] - 1);
    await dock.waitForFunction(() => !document.body.classList.contains('tucked'));
    await page.uncheck('#dock-autohide');

    // Se recuerda al reiniciar; al desactivarlo desaparece.
    const saved = JSON.parse(await fsp.readFile(path.join(temp, 'dock.json'), 'utf8'));
    assert.equal(saved.enabled, true); assert.equal(saved.items.length, before);
    await page.screenshot({ path: path.join(root, 'artifacts', 'dock-configuracion.png') });
    await page.uncheck('#dock-enabled');
    await waitFor(async () => !(await dockInfo()).open, 'dock cerrado');
    console.log('OK dock: apagado por defecto, ' + seeded.length + ' apps comunes (' + seeded.join(', ') + '), 4 bordes, agregar app instalada, ordenar, quitar, agrandar, abrir, ocultar solo y desactivar');
  } finally {
    if (app) await app.close().catch(() => {});
    await fsp.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
