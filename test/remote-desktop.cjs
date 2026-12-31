// Conexión remota de extremo a extremo con dos LumaCast en este PC y una central local: ID automática,
// activar TI, llamar, aceptar, imagen real por WebRTC, mouse y teclado (simulados: no tocan este PC),
// panel con análisis, IA de prueba, soluciones, pausar control, solo ver, rechazar y terminar.
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');
const startHub = require('./remote-hub.cjs');
const root = path.resolve(__dirname, '..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, label, timeout = 15000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await check(); if (value) return value; await sleep(80); } throw new Error('Tiempo agotado: ' + label); }

(async () => {
  const hub = await startHub({ CODIGO_TI: 'codigo-de-prueba' }), asked = [], temps = [], apps = [];
  // IA de prueba: guarda lo que recibe y responde como el modelo.
  const mock = http.createServer((request, response) => {
    let body = ''; request.on('data', chunk => { body += chunk; }).on('end', () => {
      if (request.method === 'GET') { response.end('{"data":[]}'); return; }
      const input = JSON.parse(body); asked.push(input); const plan = /Eliges acciones/.test(input.messages[0].content);
      const content = plan ? '{"pasos":[{"accion":"reparar","args":{"id":"cleanup"},"motivo":"Libera espacio"},{"accion":"ejecutar","args":{"comando":"malo"}},{"accion":"energia","args":{"plan":"equilibrado"},"motivo":"Menos límite"}]}' : '{"resumen":"La memoria no alcanza para lo que está abierto.","causas":["RAM"],"recomendaciones":["Ampliar a 16 GB"]}';
      response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 400, completion_tokens: 80 } }));
    });
  });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  async function launch(name) {
    const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumacast-remoto-' + name + '-')); temps.push(temp);
    await fsp.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
    const app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_REMOTE_SERVER: hub.url, LUMACAST_AI_MOCK: `http://127.0.0.1:${mock.address().port}/` } }); apps.push(app);
    const page = await app.firstWindow(); page.setDefaultTimeout(15000); await page.waitForSelector('#choose-send:enabled');
    return { app, page };
  }
  const hostWindow = async (host, action) => { const opened = host.app.waitForEvent('window', { predicate: page => page.url().endsWith('/remote-host.html') }); await action(); const page = await opened; await page.waitForSelector('#control:enabled'); return page; };
  const raw = host => host.app.evaluate(() => global.lumaTestRemote.dryLines.splice(0)), dry = async host => (await raw(host)).map(line => line.replace(/^admin /, ''));
  try {
    const [tech, host] = await Promise.all([launch('ti'), launch('usuario')]);
    const hostId = await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.link.id), 'ID del usuario'); assert.match(hostId, /^\d{9}$/);
    const before = tech.app.windows().length, view = await require('./remote-frame.cjs')(tech.page); assert.equal(tech.app.windows().length, before, 'no abre otra ventana'); view.setDefaultTimeout(15000);
    const problems = []; view.on('pageerror', error => problems.push(error.message)); view.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
    await waitFor(async () => /^\d{3} \d{3} \d{3}$/.test(await view.textContent('#my-id')), 'ID propia');
    // Entre equipos normales: se conecta con la ID, con pantalla y control, pero sin datos ni arreglos.
    // Copiar entrega la ID propia; Pegar la encuentra dentro de un mensaje, y se avisa si es la de este equipo.
    const clip = text => tech.app.evaluate(({ clipboard }, value) => value == null ? clipboard.readText() : clipboard.writeText(value), text), previous = await clip();
    // Con Windows bloqueado no hay portapapeles ni movimiento en pantalla: esas dos partes se omiten y se avisa.
    const locked = require('node:child_process').execSync('tasklist /fi "imagename eq LogonUI.exe"').toString().includes('LogonUI.exe'); if (locked) console.log('AVISO: Windows bloqueado, no se prueba copiar/pegar ni la fluidez de pantalla');
    if (!locked) try {
      await view.click('#copy'); await waitFor(async () => /copiada/.test(await view.textContent('#copy')), 'copiar'); assert.equal(await clip(), await view.textContent('#my-id'));
      await view.click('#paste'); await waitFor(async () => /ID de este equipo/.test(await view.textContent('#id-hint')), 'ID propia'); assert.equal(await view.isEnabled('#go'), false);
      await clip('hola, sin número'); await view.click('#paste'); await waitFor(async () => /no es una ID/.test(await view.textContent('#id-hint')), 'no es ID');
      await clip('Mi ID es ' + hostId.replace(/(\d{3})(?=\d)/g, '$1 ') + ', gracias'); await view.click('#paste'); await waitFor(() => view.isEnabled('#go'), 'pegar'); assert.equal((await view.inputValue('#other-id')).replace(/ /g, ''), hostId);
    } finally { await clip(previous); }
    await view.fill('#other-id', ''); await view.locator('#other-id').pressSequentially(hostId.slice(0, 7)); assert.match(await view.textContent('#id-hint'), /Faltan 2/); assert.equal(await view.isEnabled('#go'), false);
    await view.fill('#other-id', hostId); let plain = await hostWindow(host, () => view.click('#go'));
    assert.match(await plain.textContent('#title'), /Quieren conectarse/); assert.doesNotMatch(await plain.textContent('#sees'), /correo/); await plain.screenshot({ path: path.join(root, 'artifacts', 'remoto-solicitud-normal.png') }); await plain.uncheck('#full'); await plain.click('#control');
    await view.waitForFunction(() => document.getElementById('video').videoWidth > 300, null, { timeout: 20000 });
    await waitFor(async () => (await view.evaluate(() => session.who?.host)) === os.hostname(), 'nombre'); assert.equal(await view.isVisible('#panel'), false); assert.deepEqual(await view.evaluate(() => Object.keys(session.who)), ['host']);
    await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.host.helper.ready), 'ayudante normal'); await dry(host);
    await view.evaluate(() => control.send(JSON.stringify(['k', 65, 1]))); await waitFor(async () => (await raw(host)).includes('k 65 1'), 'control normal'); assert.equal(await view.evaluate(() => session.samples), 0, 'no mide si nadie abre el análisis');
    // Ventana de administrador adelante: se avisa, se pide control total, la persona lo permite y el mouse pasa al ayudante con permisos.
    await host.app.evaluate(() => global.lumaTestRemote.helperLine(global.lumaTestRemote.host, 'V 1')); await view.waitForSelector('#note-ask:visible'); assert.match(await view.textContent('#note-text'), /administrador/); await view.screenshot({ path: path.join(root, 'artifacts', 'remoto-bloqueada.png') });
    await view.click('#note-ask'); await plain.waitForSelector('#full-yes:visible'); assert.match(await plain.textContent('#bar-text'), /pide control total/); await plain.screenshot({ path: path.join(root, 'artifacts', 'remoto-pide-total.png') });
    await plain.click('#full-no'); await waitFor(async () => /No se dio el permiso/.test(await view.textContent('#note-text')), 'negado'); assert.equal(await host.app.evaluate(() => !!global.lumaTestRemote.host.admin), false);
    await sleep(5100); await view.click('#full-ask'); await plain.click('#full-yes'); await waitFor(async () => (await view.textContent('#mode-chip')) === 'Control total', 'control total', 40000); await raw(host);
    await view.evaluate(() => control.send(JSON.stringify(['k', 66, 1]))); await waitFor(async () => (await raw(host)).includes('admin k 66 1'), 'órdenes con permisos'); await waitFor(async () => !(await view.isVisible('#note-ask')), 'sin aviso');
    await plain.click('#pause'); await waitFor(async () => (await view.textContent('#mode-chip')) === 'Control en pausa', 'pausa total'); await raw(host); await view.evaluate(() => control.send(JSON.stringify(['k', 67, 1]))); await sleep(300); assert.ok(!(await raw(host)).some(line => /k 67/.test(line)), 'la pausa también vale para el control total'); await plain.click('#pause'); await waitFor(async () => (await view.textContent('#mode-chip')) === 'Control total', 'reanuda');
    // Analizar PC sin código de TI: medidores, procesos, componentes y revisión completa; el correo sigue siendo solo para TI.
    await host.app.evaluate(() => { global.lumaTestRemote.diagnose = async () => ({ status: 'warn', title: 'El PC está bien, con 1 cosa para revisar', categories: [{ id: 'cpu', title: 'Procesador', status: 'ok', facts: [['Temperatura', '58 °C'], ['Uso', '12 %']], findings: [{ level: 'ok', text: 'Todo bien.' }] }, { id: 'ram', title: 'Memoria RAM', status: 'warn', facts: [['Instalada', '8 GB'], ['En uso', '90 %']], findings: [{ level: 'warn', text: 'La memoria está casi llena. Aviso de prueba@correo.cl en 10.1.2.3' }] }] }); });
    asked.length = 0; await view.click('#toggle-panel'); await view.waitForSelector('.meter svg polyline'); await waitFor(async () => (await view.$$('.area')).length === 2, 'revisión'); await waitFor(async () => /memoria no alcanza/.test(await view.textContent('#ai')), 'IA', 60000);
    assert.equal(asked.length, 1); assert.match(JSON.stringify(asked[0]), /casi llena/); assert.doesNotMatch(JSON.stringify(asked[0]), /correo\.cl|10\.1\.2\.3/); assert.equal(await view.textContent('#who-mail'), '');
    await sleep(5000); await view.screenshot({ path: path.join(root, 'artifacts', 'remoto-analisis.png') });
    await view.click('[data-tab=apps]'); await waitFor(async () => (await view.$$('#apps tr')).length > 10, 'procesos'); await view.screenshot({ path: path.join(root, 'artifacts', 'remoto-procesos.png') }); await view.fill('#find', 'lumacast-no-existe'); assert.equal((await view.$$('#apps tr')).length, 0); await view.fill('#find', '');
    await view.click('[data-tab=pc]'); await waitFor(async () => (await view.$$('#facts dt')).length >= 8, 'componentes', 60000); await view.click('[data-tab=summary]');
    await view.click('#toggle-panel'); await sleep(2500); const quiet = await view.evaluate(() => session.samples); await sleep(2600); assert.equal(await view.evaluate(() => session.samples), quiet, 'al cerrar el panel deja de medir');
    await view.screenshot({ path: path.join(root, 'artifacts', 'remoto-normal.png') });
    await view.click('#hang'); await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.host === null), 'fin sin TI'); await view.waitForSelector('#start:visible');
    // «Solo ver» no incluye el análisis ni el control total.
    plain = await hostWindow(host, () => view.click('#go')); await plain.click('#view'); await view.waitForFunction(() => document.getElementById('video').videoWidth > 300 && session?.caps, null, { timeout: 20000 }); await view.click('#toggle-panel'); assert.match(await view.textContent('#note-text'), /Ver y controlar/); assert.equal(await view.isVisible('#panel'), false);
    await view.evaluate(() => { control.send(JSON.stringify({ t: 'panel', on: true })); control.send(JSON.stringify({ t: 'full' })); }); await sleep(3000); assert.equal(await view.evaluate(() => session.samples), 0); assert.equal(await host.app.evaluate(() => global.lumaTestRemote.host.full), 'off'); await view.click('#hang'); await view.waitForSelector('#start:visible'); await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.host === null), 'fin solo ver');
    await tech.app.evaluate(() => global.lumaTestRemote.cache.clear()); asked.length = 0;
    await view.click('#it summary');
    await view.fill('#tech-code', 'malo'); await view.click('#activate button'); await waitFor(async () => /no es correcto/.test(await view.textContent('#it-error')), 'código malo');
    await view.fill('#tech-code', 'codigo-de-prueba'); await view.click('#activate button'); await view.waitForSelector('#is-it:visible');
    await view.screenshot({ path: path.join(root, 'artifacts', 'remoto-inicio.png') });

    // Llamar y rechazar.
    await view.fill('#other-id', hostId.replace(/(\d{3})(?=\d)/g, '$1 '));
    let ask = await hostWindow(host, () => view.click('#go')); await view.screenshot({ path: path.join(root, 'artifacts', 'remoto-llamando.png') });
    await ask.screenshot({ path: path.join(root, 'artifacts', 'remoto-solicitud.png') });
    assert.equal(await ask.textContent('#code'), await waitFor(async () => { const code = await view.textContent('#call-code'); return /\d{4}/.test(code) && code; }, 'código'), 'mismo código en los dos lados');
    assert.equal(await host.app.evaluate(() => !!global.lumaTestRemote.host.helper), false, 'nada corre antes de aceptar');
    await ask.click('#reject').catch(() => {}); await waitFor(async () => /rechazó/.test(await view.textContent('#start-error')), 'rechazo');

    // Llamar y aceptar con control: llega la imagen real.
    ask = await hostWindow(host, () => view.click('#go')); const began = Date.now(); await ask.click('#control');
    await view.waitForFunction(() => document.getElementById('video').videoWidth > 300, null, { timeout: 20000 });
    console.log('Imagen en', Date.now() - began, 'ms');
    await waitFor(async () => /^DESKTOP|\w/.test(await view.textContent('#who-host')) && (await view.textContent('#who-host')) === os.hostname(), 'nombre del equipo');
    await view.waitForSelector('.meter');
    assert.equal(await ask.isVisible('#bar'), true, 'el usuario siempre ve la barra'); await sleep(600);
    await ask.screenshot({ path: path.join(root, 'artifacts', 'remoto-barra.png') });

    // Mouse y teclado: coordenadas de la pantalla real, letras como texto y Ctrl+C como teclas.
    await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.host.helper.ready), 'ayudante'); await dry(host);
    const screenSize = await host.app.evaluate(({ screen }) => { const d = screen.getPrimaryDisplay(); return screen.dipToScreenRect(null, d.bounds); });
    const spot = await view.evaluate(() => { const v = document.getElementById('video'), b = v.getBoundingClientRect(), s = Math.min(b.width / v.videoWidth, b.height / v.videoHeight), w = v.videoWidth * s, h = v.videoHeight * s; return { x: b.left + (b.width - w) / 2 + w * 0.25, y: b.top + (b.height - h) / 2 + h * 0.5 }; });
    const place = await tech.page.locator('#remote-frame').boundingBox(); spot.x += place.x; spot.y += place.y;
    await view.mouse.move(spot.x, spot.y); await view.mouse.down(); await view.mouse.up(); await view.evaluate(() => document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown', { key: 'ñ', code: 'Semicolon', keyCode: 192, bubbles: true, cancelable: true }))); await view.keyboard.type('A1'); await view.keyboard.press('Control+C'); await view.keyboard.press('Enter'); await view.mouse.wheel(0, 100);
    let lines = []; await waitFor(async () => { lines.push(...await dry(host)); return lines.some(line => line.startsWith('w ')); }, 'órdenes');
    const click = lines.findIndex(line => line === 'b 0 1'), at = lines[click - 1].split(' ').map(Number);
    assert.ok(Math.abs(at[1] - (screenSize.x + screenSize.width * 0.25)) <= 4 && Math.abs(at[2] - (screenSize.y + screenSize.height * 0.5)) <= 4, 'clic en su lugar: ' + at);
    assert.deepEqual(lines.filter(line => /^[uk] /.test(line)), ['u 241', 'u 65', 'u 49', 'k 17 1', 'k 67 1', 'k 67 0', 'k 17 0', 'k 13 1', 'k 13 0']);

    // Fluidez y retraso real de pantalla a pantalla: el equipo del usuario dibuja la hora en blanco y
    // negro (24 bits) y se lee en la imagen que ve el técnico. Los dos relojes son el mismo PC.
    await host.app.evaluate(({ BrowserWindow, screen }) => {
      const area = screen.getPrimaryDisplay().bounds, w = global.lumaTestMotion = new BrowserWindow({ x: area.x + 40, y: area.y + 120, width: 720, height: 200, frame: false, alwaysOnTop: true, focusable: false, show: false, webPreferences: { backgroundThrottling: false } });
      w.loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0"><canvas id=c width=720 height=200></canvas><script>const x=c.getContext("2d");(function f(){const n=Date.now()%16777216;for(let i=0;i<24;i++){x.fillStyle=(n>>i)&1?"#fff":"#000";x.fillRect(i*30,0,30,200)}requestAnimationFrame(f)})()</script>'));
      w.setAlwaysOnTop(true, 'screen-saver'); w.showInactive();
    });
    const box = await host.app.evaluate(({ screen }) => { const d = screen.getPrimaryDisplay(), b = global.lumaTestMotion.getBounds(); return { x: (b.x - d.bounds.x) / d.bounds.width, y: (b.y - d.bounds.y + 100) / d.bounds.height, w: 720 / d.bounds.width }; });
    const measure = () => view.evaluate(box => new Promise(resolve => {
      const v = document.getElementById('video'), canvas = new OffscreenCanvas(720, 1), x = canvas.getContext('2d', { willReadFrequently: true }), delays = [], start = performance.now();
      const frame = () => {
        const now = Date.now() % 16777216; x.drawImage(v, box.x * v.videoWidth, box.y * v.videoHeight, box.w * v.videoWidth, 1, 0, 0, 720, 1);
        const data = x.getImageData(0, 0, 720, 1).data; let n = 0; for (let i = 0; i < 24; i++) if (data[(i * 30 + 15) * 4] > 128) n |= 1 << i;
        if (now - n >= 0 && now - n < 5000) delays.push(now - n);
        if (performance.now() - start < 4000) v.requestVideoFrameCallback(frame); else { delays.sort((a, b) => a - b); resolve({ cuadros: Math.round(delays.length / 4), mediana: delays[delays.length >> 1], p95: delays[Math.floor(delays.length * 0.95)], ...session.stats }); }
      }; v.requestVideoFrameCallback(frame);
    }), box);
    await sleep(2500); const flow = {};
    for (const quality of ['auto', 'fluid']) { await view.selectOption('#quality', quality); await sleep(1500); flow[quality] = await measure(); console.log('Retraso real', quality, JSON.stringify(flow[quality])); }
    await view.selectOption('#quality', 'auto'); await host.app.evaluate(() => global.lumaTestMotion.destroy());
    assert.ok(locked || flow.auto.mediana < 250 && flow.auto.cuadros >= 15, 'fluida: ' + JSON.stringify(flow.auto));

    // Panel: datos del equipo, análisis con una sola consulta y sin datos personales.
    await waitFor(async () => /memoria no alcanza/.test(await view.textContent('#ai')), 'análisis IA', 60000); assert.equal(asked.length, 1, 'una consulta');
    const who = await view.evaluate(() => session.who), sentText = JSON.stringify(asked[0]); assert.equal(asked[0].model, 'gemini-flash-lite-latest');
    for (const secret of [who.host, who.email, who.name].filter(value => value && value.length > 3)) assert.ok(!sentText.includes(secret), 'la IA no recibe datos personales');
    await view.click('#ai-plan'); await view.waitForSelector('.step'); assert.equal(asked.length, 2); assert.equal(asked[1].model, '@cf/openai/gpt-oss-20b', 'otro modelo para la solución');
    assert.deepEqual(await view.$$eval('.step b', items => items.map(item => item.textContent)), ['Liberar espacio en el disco', 'Usar el plan de energía «Equilibrado»'], 'descarta lo que no está en la lista');
    await view.click('#plan .main'); await waitFor(async () => (await view.$$('#log li')).length === 2, 'soluciones'); assert.match(await view.textContent('#ai-cost'), /960 tokens/);
    await view.screenshot({ path: path.join(root, 'artifacts', 'remoto-panel.png') });
    await view.click('[data-tab=apps]'); await view.waitForSelector('#apps tr'); await view.click('[data-tab=pc]'); await view.waitForSelector('#facts dt'); assert.ok((await view.$$('#facts dt')).length >= 8);
    await view.click('[data-tab=summary]'); await host.app.evaluate(() => { global.lumaTestRemote.diagnose = async () => ({ title: 'Simulado', categories: [] }); }); await view.click('#diag'); await waitFor(async () => /Simulado/.test(await view.textContent('#diag-result')), 'diagnóstico'); await view.click('[data-tab=summary]');

    // El usuario pausa el control: ya no pasa nada de lo que haga el técnico.
    await ask.click('#pause'); await waitFor(async () => (await view.textContent('#mode-chip')) === 'Control en pausa', 'pausa'); await dry(host);
    await view.evaluate(() => { control.send(JSON.stringify(['k', 13, 1])); control.send(JSON.stringify(['b', 0, 1, 0.5, 0.5])); control.send(JSON.stringify({ t: 'act', ref: 999, name: 'reparar', args: { id: 'cleanup' } })); mouse.send(JSON.stringify([1e9, 0.5, 0.5])); });
    await sleep(400); assert.deepEqual((await dry(host)).filter(line => line !== 'r'), [], 'en pausa no hay control');
    // Un aviso que llega con la sesión ya cerrada se ignora: antes detenía LumaCast con un cuadro de error.
    await host.app.evaluate(() => { global.lumaTestErrors = []; process.on('uncaughtException', error => global.lumaTestErrors.push(error.message)); });
    await host.app.evaluate(({ ipcMain }) => { const sender = {}; ipcMain.emit('remote-host-tell', { sender, senderFrame: { url: 'file:///x/remote-host.html' } }, 'ready'); ipcMain.emit('remote-view-tell', { sender, senderFrame: null }, 'signal', {}); });
    // El usuario termina.
    await ask.evaluate(() => { for (let i = 0; i < 300; i++) remote.tell('data', '["m",0.5,0.5]'); });
    await ask.click('#end').catch(() => {}); await waitFor(async () => (await view.isVisible('#start')) && /terminó/.test(await view.textContent('#start-error')), 'fin');
    assert.equal(await host.app.evaluate(() => global.lumaTestRemote.host), null);
    await waitFor(async () => (await view.textContent('#recents')).includes(os.hostname()), 'equipo reciente');
    // Mis equipos: se le cambia el nombre, el original y la ID siguen a la vista, y no se pierde lo escrito al renovarse el estado.
    await view.click('.recent .icon'); await view.fill('.recent input', '  Notebook   de Joan '); await view.evaluate(() => paintStart()); assert.equal(await view.inputValue('.recent input'), '  Notebook   de Joan '); await view.press('.recent input', 'Enter');
    await waitFor(async () => (await view.$$('.recent form')).length === 0, 'guarda el nombre'); assert.equal(await view.textContent('.recent b'), 'Notebook de Joan'); assert.equal(await view.textContent('.recent small'), `${os.hostname()} · ID ${hostId.replace(/(\d{3})(?=\d)/g, '$1 ')}`);
    await sleep(500); await view.screenshot({ path: path.join(root, 'artifacts', 'remoto-equipos.png') });

    // Solo ver: imagen sí, control no; y termina el técnico.
    ask = await hostWindow(host, () => view.click('#go')); await ask.click('#view');
    await view.waitForFunction(() => document.getElementById('video').videoWidth > 300 && session.apps.length, null, { timeout: 20000 }); assert.equal(await view.textContent('#mode-chip'), 'Solo ver'); await waitFor(async () => (await view.textContent('#who-host')) === 'Notebook de Joan', 'nombre propio en la sesión');
    await view.evaluate(() => control.send(JSON.stringify(['k', 13, 1]))); await sleep(300); assert.deepEqual(await dry(host), []);
    await view.click('#hang'); await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.host === null), 'fin en el usuario');
    assert.deepEqual(await host.app.evaluate(() => global.lumaTestErrors), [], 'sin errores al cerrar');
    await view.waitForSelector('#start:visible'); assert.equal(await view.textContent('.recent b'), 'Notebook de Joan', 'el nombre se conserva al reconectar');
    await view.click('.recent .icon'); await view.screenshot({ path: path.join(root, 'artifacts', 'remoto-equipos-editar.png') }); await view.fill('.recent input', ''); await view.press('.recent input', 'Enter'); await waitFor(async () => (await view.$$('.recent form')).length === 0 && (await view.textContent('.recent b')) === os.hostname(), 'vuelve al original');
    const drop = view.locator('.recent .icon').nth(1); await drop.click(); assert.equal((await view.$$('.recent')).length, 1); await drop.click(); await waitFor(async () => (await view.$$('.recent')).length === 0, 'quitar'); assert.equal(await view.isVisible('#recents-card'), false);
    // Por la central no pasa contenido: solo presentación de los equipos.
    assert.ok(!hub.log.some(text => text.includes(os.hostname()) || /ramTotal|photoshop/i.test(text)), 'la central no ve datos del equipo');
    assert.deepEqual(problems, []);
    console.log('Conexión remota: OK');
  } catch (error) { for (const app of apps) for (const page of app.windows()) if (page.url().includes('remote-')) await page.screenshot({ path: path.join(root, 'artifacts', 'remoto-error-' + path.basename(page.url(), '.html') + '.png') }).catch(() => {}); throw error; } finally {
    for (const app of apps) await app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => {});
    mock.close(); hub.close(); await sleep(500); for (const temp of temps) await fsp.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
  }
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
