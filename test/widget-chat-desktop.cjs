// Burbuja flotante: mini chat con la IA en el menú de clic izquierdo (con historial), la IA usa el
// módulo OneDrive de LumaCast (simulado en modo de prueba), vuelta sola a la esquina si nadie usa la
// burbuja y, con el equipo sin uso, LumaCast se va solo a la esquina. No mueve el cursor real.
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..');
const artifacts = path.join(root, 'artifacts');
const near = (a, b, d = 2) => Math.abs(a - b) <= d;
async function waitFor(check, label, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 150)); }
  throw new Error('Tiempo agotado: ' + label);
}
// El chat no tapa ninguna burbuja ni el avatar (rectángulos en la pantalla).
async function chatClear(app, widget) {
  const menu = (await windowInfo(app, 'widget.html')).bounds, chatRect = (await windowInfo(app, 'widget-chat.html')).bounds;
  const items = await widget.evaluate(() => [...document.querySelectorAll('.bubble:not(.off-set):not(.bubble-add) .bubble-face'), document.getElementById('logo')].map(node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }));
  return items.every(r => { const x = menu.x + r.x, y = menu.y + r.y; return x + r.w <= chatRect.x || x >= chatRect.x + chatRect.width || y + r.h <= chatRect.y || y >= chatRect.y + chatRect.height; });
}
const windowInfo = (app, name) => app.evaluate(({ BrowserWindow, screen }, file) => {
  const w = BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/' + file));
  return w ? { visible: w.isVisible(), bounds: w.getBounds(), display: screen.getPrimaryDisplay().bounds, work: screen.getPrimaryDisplay().workArea } : null;
}, name);

(async () => {
  await fs.mkdir(artifacts, { recursive: true });
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-wchat-'));
  await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  const tools = [], taskResults = [];
  const server = http.createServer((request, response) => {
    let body = ''; request.on('data', chunk => (body += chunk)); request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      if (request.url === '/models') return response.end(JSON.stringify({ data: [{ id: 'gemini-flash-lite-latest' }] }));
      const input = JSON.parse(body);
      tools.push((input.tools || []).map(tool => tool.function.name));
      const lastUser = [...input.messages].reverse().find(item => item.role === 'user');
      const done = input.messages.slice(input.messages.lastIndexOf(lastUser)).some(item => item.role === 'tool');
      const reply = content => response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 300, completion_tokens: 10 } }));
      const call = (name, args) => response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 't' + Date.now(), type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 300, completion_tokens: 8 } }));
      if (/página de prueba/i.test(lastUser.content)) return done ? reply('Listo, envié la **página de prueba**.') : call('imprimir_pagina_prueba', {});
      if (/suma en el pc/i.test(lastUser.content)) return done ? reply('Preparé la tarea: presiona Ejecutar.') : call('ejecutar_tarea', { descripcion: 'Sumar 2 + 3 en PowerShell', comando: 'Write-Output ("Suma: " + (2 + 3))' });
      if (/^\[Resultado de la tarea/.test(lastUser.content)) { taskResults.push(lastUser.content); return reply(/Suma: 5/.test(lastUser.content) ? 'La tarea terminó: la suma dio **5**.' : 'No vi el resultado.'); }
      if (/onedrive/i.test(lastUser.content) && !done) return response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'o1', type: 'function', function: { name: 'reiniciar_onedrive', arguments: '{}' } }] } }], usage: { prompt_tokens: 400, completion_tokens: 8 } }));
      response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: /onedrive/i.test(lastUser.content) ? 'Listo, **reinicié OneDrive** desde su módulo de LumaCast.' : 'Hola, ¿en qué te ayudo?' } }], usage: { prompt_tokens: 500, completion_tokens: 12 } }));
    });
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const env = { ...process.env, LUMACAST_AI_MOCK: `http://127.0.0.1:${server.address().port}/`, LUMACAST_WIDGET_IDLE_MS: '20000' };
  let app;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env });
    const page = await app.firstWindow(); page.setDefaultTimeout(20000);
    await page.waitForSelector('#choose-send:enabled');
    // Módulo OneDrive ya funciona: estado real (solo lectura) y reinicio (simulado en la prueba).
    await page.evaluate(() => openLab('onedrive'));
    await page.waitForFunction(() => { const dd = document.querySelector('#lab-detail .lab-rows dd'); return dd && dd.textContent !== 'Revisando…'; }, null, { timeout: 30000 });
    assert.match(await page.textContent('#lab-detail .lab-chip-dev'), /Disponible/);
    assert.equal(await page.isEnabled('#lab-detail .lab-action'), true, 'Botón Reiniciar OneDrive activo');
    await page.click('#lab-detail .lab-action');
    await page.waitForFunction(() => /Simulado/.test(document.querySelector('#lab-detail .lab-soon').textContent));
    await page.screenshot({ path: path.join(artifacts, 'modulo-onedrive.png') });
    const opened = app.waitForEvent('window');
    await page.click('#window-minimize');
    const widget = await opened; widget.setDefaultTimeout(15000);
    await widget.waitForLoadState('domcontentloaded');
    await waitFor(async () => (await windowInfo(app, 'widget.html'))?.visible, 'burbuja visible');
    const home = (await windowInfo(app, 'widget.html')).bounds;
    assert.ok(near(home.width, 196) && near(home.height, 40), 'Barra compacta en la esquina ' + JSON.stringify(home));

    // Clic izquierdo: burbujas, entre ellas la de Gemini; el chat no se abre solo.
    await widget.click('#bar', { position: { x: 22, y: 20 } });
    await waitFor(async () => (await windowInfo(app, 'widget.html')).bounds.width === 320, 'menú abierto');
    await widget.waitForFunction(() => document.getElementById('stage').classList.contains('bloom'));
    assert.equal(await widget.isVisible('#tool-gemini'), true, 'Burbuja de Gemini en el menú');
    // En orden desde Inicio (las burbujas brotan una tras otra: el retraso crece).
    const order = await widget.evaluate(() => [...document.querySelectorAll('.bubble:not(.off-set):not(.bubble-add)')].map(node => [node.id, parseInt(node.style.getPropertyValue('--d'))]).sort((a, b) => a[1] - b[1]).map(item => item[0]));
    assert.deepEqual(order, ['tool-home', 'tool-cast', 'tool-net', 'tool-vpn', 'tool-gemini']);
    assert.equal(await windowInfo(app, 'widget-chat.html'), null, 'El chat no se abre solo');
    await new Promise(resolve => setTimeout(resolve, 700));
    await widget.screenshot({ path: path.join(artifacts, 'burbujas-menu.png') });
    // Clic en Gemini: mini ventana de chat. En la barra de tareas no cabe bajo el avatar: va sobre las burbujas.
    const chatOpened = app.waitForEvent('window');
    await widget.click('#tool-gemini');
    const chat = await chatOpened; chat.setDefaultTimeout(20000);
    await chat.waitForLoadState('domcontentloaded');
    await waitFor(async () => (await windowInfo(app, 'widget-chat.html'))?.visible, 'mini chat visible');
    const menu = (await windowInfo(app, 'widget.html')).bounds;
    await waitFor(async () => near((await windowInfo(app, 'widget-chat.html')).bounds.height, 360), 'ventana de chat');
    const small = (await windowInfo(app, 'widget-chat.html')).bounds;
    assert.ok(await chatClear(app, widget), 'El chat va al lado de las burbujas sin taparlas ' + JSON.stringify({ menu, small }));
    assert.ok(small.y + small.height <= small.y + 360 && small.y + small.height <= (await windowInfo(app, 'widget-chat.html')).work.y + (await windowInfo(app, 'widget-chat.html')).work.height, 'Dentro del área de trabajo');
    assert.equal(await chat.getAttribute('#input', 'placeholder'), 'Pídele algo a la IA…');
    assert.match(await chat.textContent('#log'), /Hola, soy la IA de LumaCast/);
    await widget.waitForFunction(() => document.getElementById('tool-gemini').classList.contains('is-on'));
    assert.equal(await chat.evaluate(() => document.activeElement.id), 'input', 'Lista para escribir');
    await chat.screenshot({ path: path.join(artifacts, 'mini-chat-vacio.png') });
    // Cerrar (×) oculta solo el chat; el menú sigue abierto. Gemini lo vuelve a abrir.
    await chat.click('#shrink');
    await waitFor(async () => !(await windowInfo(app, 'widget-chat.html')).visible, 'chat cerrado con ×');
    assert.equal((await windowInfo(app, 'widget.html')).bounds.width, 320, 'Menú sigue abierto');
    await widget.click('#tool-gemini');
    await waitFor(async () => (await windowInfo(app, 'widget-chat.html')).visible, 'chat de nuevo');

    // Primer mensaje: el chat crece y muestra la respuesta. La IA usa el módulo OneDrive de LumaCast.
    await chat.fill('#input', 'reinicia mi OneDrive');
    await chat.press('#input', 'Enter');
    await chat.waitForFunction(() => /reinicié OneDrive/.test(document.getElementById('log').textContent), null, { timeout: 30000 });
    const log = await chat.textContent('#log');
    assert.match(log, /reinicia mi OneDrive/);
    assert.match(log, /Hecho: Simulado en modo de prueba: reiniciar onedrive/, 'Aviso de lo que hizo');
    assert.equal(await chat.textContent('.card button'), 'Abrir OneDrive', 'Botón al módulo');
    assert.equal(await chat.textContent('.msg.assistant:last-child strong'), 'reinicié OneDrive', 'Formato de la respuesta');
    // Agente especialista: solo las herramientas de OneDrive (más «derivar» para pasar a otro).
    assert.ok(tools[0].includes('reiniciar_onedrive') && tools[0].includes('derivar') && !tools[0].includes('ver_impresoras'), 'Agente de Office y OneDrive: ' + tools[0]);
    assert.match(log, /Agente: Office y OneDrive/, 'Se ve qué agente respondió');
    const big = (await windowInfo(app, 'widget-chat.html')).bounds;
    assert.ok(await chatClear(app, widget), 'Sigue sin tapar las burbujas');
    assert.equal((await windowInfo(app, 'widget.html')).bounds.width, 320, 'El menú sigue abierto mientras se chatea');
    await chat.screenshot({ path: path.join(artifacts, 'mini-chat.png') });

    // Tareas: página de prueba directa (simulada en la prueba) y tarea libre que solo corre con «Ejecutar».
    await chat.fill('#input', 'imprime una página de prueba'); await chat.press('#input', 'Enter');
    await chat.waitForFunction(() => /página de prueba/.test(document.querySelector('.msg.assistant:last-child')?.textContent || '') && !document.querySelector('.wait'), null, { timeout: 30000 });
    assert.match(await chat.textContent('#log'), /Hecho: Simulado en modo de prueba: imprimir pagina prueba/);
    await chat.fill('#input', 'haz una suma en el pc'); await chat.press('#input', 'Enter');
    await chat.waitForSelector('.card.task', { timeout: 30000 });
    assert.match(await chat.textContent('.card.task .code'), /Write-Output/, 'Se ve el comando antes de ejecutarlo');
    assert.equal(taskResults.length, 0, 'No corre sin el clic');
    await chat.click('.card.task button:not(.ghost)');
    await chat.waitForFunction(() => /la suma dio/.test(document.getElementById('log').textContent), null, { timeout: 30000 });
    assert.match(taskResults[0], /Terminó bien[\s\S]*Suma: 5/, 'El resultado vuelve a la IA');
    assert.match(await chat.textContent('#log .msg.note:last-of-type, #log'), /Resultado de la tarea «Sumar 2 \+ 3/);
    await chat.screenshot({ path: path.join(artifacts, 'mini-chat-tarea.png') });
    const done = JSON.parse(await fs.readFile(path.join(temp, 'ai-acciones.json'), 'utf8'));
    assert.ok(done.some(item => item.tool === 'ejecutar_tarea' && item.ok && /Suma: 5/.test(item.message)), 'Tarea en el registro');
    // Una tarea se ejecuta una sola vez.
    assert.equal(await chat.isDisabled('.card.task button:not(.ghost)'), true);
    // Historial: el chat quedó guardado (mismo historial que el chat de Inicio).
    await chat.click('#new');
    assert.equal(await chat.locator('#log .msg').count(), 0, 'Nuevo chat vacío');
    await chat.click('#history-toggle');
    await chat.waitForSelector('.chat-row');
    assert.match(await chat.textContent('.chat-row b'), /reinicia mi OneDrive/);
    await chat.screenshot({ path: path.join(artifacts, 'mini-chat-historial.png') });
    await chat.click('.chat-row');
    await chat.waitForFunction(() => /reinicié OneDrive/.test(document.getElementById('log').textContent));
    // Registro de la IA: la acción quedó anotada.
    const actions = JSON.parse(await fs.readFile(path.join(temp, 'ai-acciones.json'), 'utf8'));
    assert.ok(actions.some(item => item.tool === 'reiniciar_onedrive' && item.ok), 'Registro de acciones');

    // Escape cierra el menú y el chat.
    await chat.press('#input', 'Escape');
    await waitFor(async () => !(await windowInfo(app, 'widget-chat.html')).visible, 'chat oculto');
    await waitFor(async () => near((await windowInfo(app, 'widget.html')).bounds.height, 40), 'menú cerrado');

    // Sin usar la burbuja (en la prueba 20 s; de verdad 10 min) vuelve sola a la esquina.
    await app.evaluate(() => { const w = global.lumaTestWidget; w.bar = { x: 700, y: 320 }; w.touch(); w.place(); });
    await waitFor(async () => near((await windowInfo(app, 'widget.html')).bounds.width, 60), 'avatar flotando lejos');
    const away = (await windowInfo(app, 'widget.html')).bounds;
    assert.ok(away.x > 600, 'Movida al centro ' + JSON.stringify(away));
    // Borde iluminado según el fondo: claro → color del avatar; oscuro → blanco muy tenue.
    const glow = () => widget.evaluate(() => getComputedStyle(document.getElementById('bar')).boxShadow);
    await app.evaluate(() => global.lumaTestWidget.forceBackdrop('light'));
    await widget.waitForFunction(() => /34, 200, 255/.test(getComputedStyle(document.getElementById('bar')).boxShadow));
    await new Promise(resolve => setTimeout(resolve, 600));
    await widget.screenshot({ path: path.join(artifacts, 'borde-fondo-claro.png') });
    await app.evaluate(() => global.lumaTestWidget.forceBackdrop('dark'));
    await widget.waitForFunction(() => /255, 255, 255/.test(getComputedStyle(document.getElementById('bar')).boxShadow));
    await new Promise(resolve => setTimeout(resolve, 600));
    await widget.screenshot({ path: path.join(artifacts, 'borde-fondo-oscuro.png') });
    // Pegado o cerca de un costado: sin borde.
    await app.evaluate(({ screen }) => { const w = global.lumaTestWidget, b = screen.getPrimaryDisplay().bounds; w.bar = { x: b.x + b.width - 40, y: 320 }; w.touch(); w.place(); });
    await widget.waitForFunction(() => document.getElementById('stage').classList.contains('near-edge'));
    await new Promise(resolve => setTimeout(resolve, 800)); // fin de la transición
    assert.ok(!/34, 200, 255|255, 255, 255/.test(await glow()), 'Sin borde en el costado: ' + await glow());
    await app.evaluate(() => { const w = global.lumaTestWidget; w.bar = { x: 700, y: 320 }; w.touch(); w.place(); });
    await widget.waitForFunction(() => !document.getElementById('stage').classList.contains('near-edge'));
    await waitFor(async () => { const b = (await windowInfo(app, 'widget.html')).bounds; return near(b.x, home.x) && near(b.y, home.y) && near(b.width, 196); }, 'vuelve sola a la esquina', 40000);
    assert.equal(await widget.evaluate(() => document.getElementById('stage').classList.contains('floating')), false, 'De nuevo la barra');
    await app.close(); app = null;

    // Equipo sin uso (de verdad 30 min; aquí simulado): LumaCast se va solo a la esquina.
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...env, LUMACAST_PC_IDLE_SECONDS: '5', LUMACAST_PC_IDLE_FAKE: '600' } });
    const again = await app.firstWindow();
    await again.waitForSelector('#choose-send:enabled');
    await waitFor(async () => (await windowInfo(app, 'widget.html'))?.visible, 'pasó a la burbuja por inactividad', 15000);
    const main = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/index.html')).isVisible());
    assert.equal(main, false, 'La ventana principal se ocultó');
    const corner = (await windowInfo(app, 'widget.html')).bounds;
    assert.ok(near(corner.x, home.x) && near(corner.y, home.y), 'En la esquina inferior izquierda ' + JSON.stringify(corner));
    console.log('OK burbuja: diseño compacto, mini chat con historial bajo el menú, la IA usa el módulo OneDrive, vuelve sola a la esquina (burbuja sin uso y equipo sin uso).');
  } finally {
    if (app) await app.close().catch(() => {});
    server.close();
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
