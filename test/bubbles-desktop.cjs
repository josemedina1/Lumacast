// Burbujas a elección, giro con la rueda en los costados y la esquina, y tuerca/Volver de cada módulo.
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..'), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), shot = name => path.join(root, 'artifacts', name + '.png');
async function waitFor(check, label, timeout = 10000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await check(); if (value) return value; await sleep(60); } throw new Error('Tiempo agotado: ' + label); }
(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-burbujas-')); fs.writeFileSync(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  const app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp] });
  try {
    const page = await app.firstWindow(), problems = []; page.setDefaultTimeout(10000); page.on('pageerror', error => problems.push(error.message)); await page.waitForSelector('#choose-send:enabled');
    // Tuerca: en un módulo sin configuración propia, el menú general; nunca la de Transmitir pantalla.
    for (const [button, section] of [['home-remote', 'remote'], ['home-record', 'record'], ['home-voice', 'voice'], ['home-internet', 'internet'], ['home-fixall', 'fixall']]) {
      await page.evaluate(([id, name]) => (name === 'remote' ? show(name) : document.getElementById(id).click()), [button, section]); await page.waitForSelector('#' + section + ':visible'); await page.click('#page-settings'); await sleep(150);
      assert.equal(await page.isVisible('#settings'), false, section + ': no abre la configuración de la transmisión'); assert.equal(await page.isVisible('#' + section), true, section);
      if (section === 'remote') { assert.equal(await page.isVisible('#settings-menu'), true); await page.screenshot({ path: shot('tuerca-remota') }); }
      if (await page.isVisible('#settings-menu')) await page.keyboard.press('Escape');
      await page.evaluate(() => show('home'));
    }
    // Volver (y Guardar) regresan al módulo desde donde se abrió la configuración.
    for (const leave of ['#settings-cancel', '#save-settings']) { await page.evaluate(() => show('remote')); await page.waitForSelector('#remote:visible'); await page.click('#page-settings'); await page.click('#menu-connection'); await page.waitForSelector('#settings:visible'); await page.click(leave); await page.waitForSelector('#remote:visible'); }
    await page.evaluate(() => show('home'));

    // Editor: agregar, quitar, ordenar; queda guardado en el equipo.
    await page.click('#page-settings'); await page.click('#menu-bubbles'); await page.waitForSelector('#bubbles-dialog[open]'); const mine = () => page.$$eval('#bubbles-list li', rows => rows.map(row => row.dataset.id));
    assert.deepEqual(await mine(), ['tool-home', 'tool-cast', 'tool-net', 'tool-vpn', 'tool-gemini']);
    const sizes = await page.$$eval('#bubbles-rest .pick-card', cards => [...new Set(cards.map(card => Math.round(card.getBoundingClientRect().width) + 'x' + Math.round(card.getBoundingClientRect().height)))]); assert.ok(sizes.length <= 2, 'tarjetas iguales ' + sizes);
    await page.screenshot({ path: shot('burbujas-editor') }); await page.click('#bubbles-rest .pick-card:has-text("Grabar pantalla")'); await waitFor(async () => (await mine()).length === 6, 'agregada');
    await page.click('#bubbles-list [data-id=tool-record] [title=Subir]'); await waitFor(async () => (await mine()).indexOf('tool-record') === 4, 'subió'); await page.click('#bubbles-list [data-id=tool-gemini] [title=Quitar]'); await waitFor(async () => (await mine()).length === 5, 'quitada');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(temp, 'widget-bubbles.json'), 'utf8')).tools, ['tool-home', 'tool-cast', 'tool-net', 'tool-vpn', 'tool-record']);
    while (await page.locator('#bubbles-rest .pick-card').count()) { const before = await page.locator('#bubbles-rest .pick-card').count(); await page.click('#bubbles-rest .pick-card >> nth=0'); await waitFor(async () => (await page.locator('#bubbles-rest .pick-card').count()) < before, 'otra más'); }
    const total = (await mine()).length; assert.equal(total, 16); await page.click('#bubbles-dialog-close');

    const opened = app.waitForEvent('window'); await page.click('#window-minimize'); const widget = await opened; widget.on('pageerror', error => problems.push(error.message)); await widget.waitForSelector('#bar'); await sleep(900);
    const at = async (x, y) => { await widget.evaluate(() => (open ? setOpen(false) : null)); await app.evaluate(({ screen }, [fx, fy]) => { const w = global.lumaTestWidget, { bounds } = screen.getPrimaryDisplay(); w.bar = fx === null ? null : { x: Math.round(bounds.x + bounds.width * fx) - 22, y: Math.round(bounds.y + bounds.height * fy) - 20 }; w.place(); }, [x, y]); await sleep(150); await widget.evaluate(() => toggleMenu('tools')); await sleep(1100); };
    const seen = () => widget.$$eval('.bubble', nodes => nodes.filter(n => !n.classList.contains('off-set') && !n.classList.contains('spin-out') && n.checkVisibility() && Number(getComputedStyle(n).opacity) > 0.9).map(n => { const r = n.getBoundingClientRect(); const ids = menuIds(), i = ids.indexOf(n.id); return { id: n.id, x: r.x + r.width / 2, y: r.y + r.height / 2, s: spin ? LumaBubbles.spinSlot(i, offset, ids.length, spin.slots).s : i }; }).sort((a, b) => a.s - b.s));
    const inside = async label => { const list = await seen(), [w, h] = await widget.evaluate(() => [innerWidth, innerHeight]); for (const p of list) assert.ok(p.x > 20 && p.x < w - 20 && p.y > 20 && p.y < h - 20, label + ' dentro ' + JSON.stringify(p)); for (const p of list) for (const q of list) if (p !== q) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) > 52, label + ' no se tocan ' + p.id + ' ' + q.id); return list; };
    for (const [name, x, y] of [['izquierda', 0, 0.5], ['derecha', 1, 0.5], ['esquina', null, null]]) {
      await at(x, y); assert.equal(await widget.evaluate(() => document.getElementById('stage').classList.contains('has-spin')), true, name + ' gira'); const first = await inside(name); assert.equal(first[0].id, 'tool-home'); await widget.screenshot({ path: shot('burbujas-giro-' + name), omitBackground: true });
      const orb = await widget.evaluate(() => { const r = document.getElementById('logo').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }); await widget.mouse.move(first[1].x, first[1].y);
      // Rueda hacia abajo: avanza de a una, siempre a la misma distancia del avatar; hacia arriba, vuelve.
      await widget.mouse.wheel(0, 120); await sleep(100); const radii = await widget.$$eval('.bubble:not(.off-set):not(.spin-out):not(.bubble-add)', (nodes, o) => nodes.map(n => { const s = getComputedStyle(n); return Math.round(Math.hypot(parseFloat(s.getPropertyValue('--x')) - o.x, parseFloat(s.getPropertyValue('--y')) - o.y)); }), orb); assert.ok(Math.max(...radii) - Math.min(...radii) <= 3, name + ': círculo ' + radii);
      await sleep(800); const second = await inside(name + ' girado'); assert.equal(second[0].id, first[1].id); assert.equal(second.length, first.length); await widget.mouse.wheel(0, -240); await sleep(1000); const third = await seen(); assert.equal(third.some(p => p.id === 'tool-dock'), true, name + ': da la vuelta hacia atrás');
      await widget.click('#spin-next'); await sleep(900); assert.deepEqual((await seen()).map(p => p.id).sort(), first.map(p => p.id).sort(), 'flecha');
      for (let i = 0; i < 7; i++) { await widget.keyboard.press('ArrowRight'); await sleep(320); } assert.equal(await widget.evaluate(() => document.activeElement.classList.contains('bubble')), true, 'teclado');
    }
    // Al centro caben todas, sin girar.
    await at(0.5, 0.45); assert.equal(await widget.evaluate(() => document.getElementById('stage').classList.contains('has-spin')), false); assert.equal((await inside('centro')).length, total); await widget.screenshot({ path: shot('burbujas-centro'), omitBackground: true });
    // Una burbuja nueva abre su sección; «Elegir burbujas» (clic derecho) abre el editor.
    await widget.click('#tool-diag'); await page.waitForSelector('#diag:visible'); await page.click('#window-minimize'); await sleep(900); await widget.evaluate(() => toggleMenu('settings')); await sleep(900); await widget.click('#tool-edit'); await page.waitForSelector('#bubbles-dialog[open]'); await sleep(300);
    await page.evaluate(() => LumaTheme.set('light')); await sleep(200); await page.screenshot({ path: shot('burbujas-editor-claro') }); await page.click('#bubbles-reset'); await waitFor(async () => (await mine()).length === 5, 'las de siempre');
    assert.deepEqual(problems, []); console.log('Burbujas, giro y tuerca: OK');
  } catch (error) { await app.windows()[0]?.screenshot({ path: shot('burbujas-error') }).catch(() => {}); throw error; } finally { await app.evaluate(({ app: self }) => self.exit(0)).catch(() => {}); await sleep(400); fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
})().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
