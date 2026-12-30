// Asistente de IA con un proveedor de prueba local (API compatible con OpenAI): conectar con clave,
// elegir modelo, conversar, herramienta «proponer_reparacion» con botón y panel de uso. Sin internet
// ni claves reales; no se ejecuta ninguna reparación.
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..');

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-ai-'));
  await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  let chats = 0; const installs = new Set();
  const server = http.createServer((request, response) => {
    let body = ''; request.on('data', chunk => (body += chunk)); request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      if (request.url === '/models') return response.end(JSON.stringify({ data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }, { id: 'models/gemini-2.5-flash' }, { id: '@cf/openai/gpt-oss-120b' }, { id: '@cf/mistralai/mistral-small-3.1-24b-instruct' }] }));
      chats++; if (request.headers['x-lumacast-install']) installs.add(request.headers['x-lumacast-install']);
      const input = JSON.parse(body);
      response.setHeader('x-ratelimit-limit-requests', '1000'); response.setHeader('x-ratelimit-remaining-requests', String(1000 - chats));
      // «no imprime»: revisa (solo lectura, real), intenta vaciar la cola (sin servicio en la prueba) y responde.
      const lastUser = [...input.messages].reverse().find(item => item.role === 'user');
      // Tarea libre: la IA la propone (botón «Ejecutar») y luego recibe el resultado.
      if (/tarea en el pc/.test(lastUser.content)) {
        if (input.messages.at(-1).role === 'user') return void setTimeout(() => response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'x1', type: 'function', function: { name: 'ejecutar_tarea', arguments: JSON.stringify({ descripcion: 'Ver la versión de PowerShell', comando: 'Write-Output ("Versión " + $PSVersionTable.PSVersion.Major)' }) } }] } }], usage: { prompt_tokens: 400, completion_tokens: 20 } })), 1500);
        return response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Preparé la tarea: presiona Ejecutar.' } }], usage: { prompt_tokens: 420, completion_tokens: 8 } }));
      }
      if (/^\[Resultado de la tarea/.test(lastUser.content)) return response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: /Versión 5/.test(lastUser.content) ? 'Tu PowerShell es la versión **5**.' : 'No vi el resultado.' } }], usage: { prompt_tokens: 430, completion_tokens: 8 } }));
      if (/imprime/.test(lastUser.content)) {
        const tools = input.messages.slice(input.messages.lastIndexOf(lastUser)).filter(item => item.role === 'tool').length;
        const call = name => response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'p' + tools, type: 'function', function: { name, arguments: '{}' } }] } }], usage: { prompt_tokens: 500, completion_tokens: 10 } }));
        if (tools === 0) return call('ver_impresoras');
        if (tools === 1) return call('vaciar_cola_impresion');
        return response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Revisé tus impresoras e intenté vaciar la cola.' } }], usage: { prompt_tokens: 600, completion_tokens: 12 } }));
      }
      if (input.messages.at(-1).role === 'user') return response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'proponer_reparacion', arguments: JSON.stringify({ reparaciones: ['audio'], motivo: 'Los servicios de audio pueden estar detenidos.' }) } }] } }], usage: { prompt_tokens: 850, completion_tokens: 30 } }));
      response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Te propongo reparar el sonido: reinicia los servicios de audio de Windows.' } }], usage: { prompt_tokens: 990, completion_tokens: 25 } }));
    });
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let app;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_AI_MOCK: `http://127.0.0.1:${server.address().port}/` } });
    const page = await app.firstWindow(); page.setDefaultTimeout(20000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('#choose-send:enabled');
    assert.equal(await page.isVisible('#ai-input'), true, 'el chat está bajo el avatar en Inicio');
    // «Gemini gratis» (servidor de LumaCast) funciona sin cuenta ni clave: es el modelo por defecto.
    await page.waitForFunction(() => document.getElementById('ai-model').value === 'lumacast|gemini-2.5-flash');
    await page.fill('#ai-input', 'hola sin cuenta'); await page.press('#ai-input', 'Enter');
    await page.waitForSelector('.ai-msg[data-role=assistant]');
    assert.equal(installs.size, 1, 'envía solo el identificador anónimo del equipo');
    assert.ok([...installs][0].match(/^[0-9a-f-]{36}$/));
    await page.click('#ai-clear');
    assert.equal(await page.isHidden('#ai-log'), true, 'Nuevo chat limpia la conversación');
    // Configuraciones: el chat anterior quedó guardado y se puede volver a abrir.
    await page.click('#ai-connect-open');
    await page.waitForSelector('#ai-dialog[open] .ai-chat-row');
    assert.match(await page.textContent('#ai-chats-panel'), /hola sin cuenta/);
    await page.click('.ai-chat-open');
    await page.waitForFunction(() => /hola sin cuenta/.test(document.getElementById('ai-log').textContent));
    assert.equal(await page.isVisible('#ai-dialog'), false);
    const chats = await fs.readFile(path.join(temp, 'ai-chats.dat'));
    assert.ok(!chats.toString('latin1').includes('hola sin cuenta'), 'los chats se guardan cifrados');
    await page.click('#ai-clear');
    await page.click('#ai-connect-open');
    await page.waitForSelector('#ai-dialog[open]');
    await page.click('#ai-tab-accounts');
    // Sin cuentas ni claves: solo los modelos gratis de LumaCast y la IA local; ningún campo de clave.
    assert.deepEqual(await page.$$eval('#ai-providers .ai-provider', items => items.map(item => item.dataset.provider)), ['lumacast', 'local']);
    assert.match(await page.textContent('[data-provider="lumacast"]'), /Listo para usar/);
    assert.match(await page.textContent('[data-provider="local"]'), /No instalada|Cerrada|Funcionando|Falta/);
    assert.equal(await page.$$eval('#ai-providers input[type=password]', items => items.length), 0, 'sin campos de clave');
    assert.equal(await page.textContent('#ai-tab-accounts'), 'Modelos');
    await page.screenshot({ path: path.join(root, 'artifacts', 'conectar-ia.png') });
    // Modelos gratis en el selector del chat: una lista simple, sin títulos de grupo.
    await page.click('#ai-dialog-close');
    assert.equal(await page.$$eval('#ai-model optgroup', groups => groups.length), 0);
    assert.ok(await page.$$eval('#ai-model option', items => items.some(item => item.value === 'lumacast|@cf/openai/gpt-oss-120b' && /GPT-OSS 120B/.test(item.textContent))));
    // Claves de una versión anterior (empresa y personal) siguen funcionando, cifradas.
    await page.evaluate(async () => { await window.tsg.aiSetKey('gemini', 'AIza' + 'E'.repeat(35), true); await window.tsg.aiSetKey('groq', 'gsk_' + 'T'.repeat(52), false); });
    const company = await fs.readFile(path.join(temp, 'ia-empresa.dat'), 'utf8');
    assert.ok(company.length > 20 && !company.includes('AIza'), 'clave de empresa cifrada (DPAPI de equipo)');
    await page.evaluate(() => aiInit());
    await page.waitForFunction(() => [...document.getElementById('ai-model').options].some(option => option.value === 'gemini|gemini-2.5-flash'));
    await page.waitForFunction(() => [...document.getElementById('ai-model').options].some(option => option.value === 'groq|llama-3.3-70b-versatile'));
    await page.selectOption('#ai-model', 'groq|llama-3.3-70b-versatile');
    assert.equal(await page.$$eval('#ai-model option', items => items.some(item => /whisper/.test(item.value))), false, 'sin modelos de audio');
    // Conversación con herramienta
    await page.fill('#ai-input', 'no tengo sonido'); await page.press('#ai-input', 'Enter');
    await page.waitForSelector('.ai-msg[data-role=assistant]');
    assert.match(await page.textContent('.ai-msg[data-role=assistant]'), /reparar el sonido/);
    assert.match(await page.textContent('.ai-action'), /Sonido/);
    assert.equal(await page.isVisible('.ai-action button:has-text("Reparar ahora")'), true, 'la reparación espera el clic del usuario');
    // La IA revisa y arregla por su cuenta: queda en el chat y en el Registro de Configuraciones.
    await page.fill('#ai-input', 'no imprime'); await page.press('#ai-input', 'Enter');
    await page.waitForFunction(() => /intenté vaciar la cola/.test(document.getElementById('ai-log').textContent), null, { timeout: 90000 }).catch(async error => { console.log('LOG:', (await page.textContent('#ai-log')).slice(-600)); throw error; });
    assert.match(await page.textContent('#ai-log'), /No resultó: El servicio de LumaCast no está activo \(modo de prueba\)/);
    assert.equal(await page.isVisible('.ai-action button:has-text("Activar servicio")'), true, 'Botón para activar el servicio en el mismo chat');
    await page.click('#ai-connect-open'); await page.click('#ai-tab-log');
    await page.waitForSelector('#ai-log-panel .ai-log-row');
    const log = await page.textContent('#ai-log-panel');
    assert.match(log, /Revisó impresoras/); assert.match(log, /Vació la cola de impresión/);
    await page.screenshot({ path: path.join(root, 'artifacts', 'registro-ia.png') });
    await page.click('#ai-dialog-close');
    // Conversación larga: el chat hace scroll por dentro y la página no se deforma.
    const before = await page.evaluate(() => { const box = document.querySelector('.home-hero').getBoundingClientRect(); return { top: box.top, height: box.height }; });
    for (let i = 0; i < 4; i++) { await page.fill('#ai-input', 'otra pregunta larga ' + i + ' '.repeat(2) + 'x'.repeat(120)); await page.press('#ai-input', 'Enter'); await page.waitForFunction(count => document.querySelectorAll('.ai-msg[data-role=assistant]').length >= count, i + 2); }
    const after = await page.evaluate(() => { const hero = document.querySelector('.home-hero'), log = document.getElementById('ai-log'), main = document.querySelector('main').getBoundingClientRect(), box = hero.getBoundingClientRect(), bar = document.querySelector('.ai-bar').getBoundingClientRect(); return { top: box.top, height: box.height, scrolled: hero.scrollTop + document.getElementById('home').scrollTop + document.querySelector('main').scrollTop, logScrolls: log.scrollHeight > log.clientHeight, barInside: bar.bottom <= main.bottom + 1, pageScroll: document.documentElement.scrollHeight > innerHeight + 1 }; });
    assert.equal(after.scrolled, 0, 'Inicio no se desplaza'); assert.ok(after.logScrolls, 'el chat tiene scroll propio'); assert.ok(after.barInside, 'la barra del chat queda visible'); assert.equal(after.pageScroll, false);
    assert.ok(Math.abs(after.top - before.top) < 2, 'el bloque del avatar no se mueve');
    // Aro de uso y panel de límites.
    assert.match(await page.textContent('#ai-ring-text'), /^\d+%$/);
    assert.deepEqual(await page.$$eval('.ai-bar > *:not([hidden])', items => items.map(item => item.id)), ['ai-usage-open', 'ai-model', 'ai-profile-chip', 'ai-clear', 'ai-connect-open'], 'el aro va primero, a la izquierda del modelo');
    assert.equal(await page.textContent('#ai-connect-open'), '', 'Configuraciones es solo la tuerca');
    await page.hover('#ai-connect-open');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('ai-connect-open'), '::after').opacity === '1');
    assert.match(await page.evaluate(() => getComputedStyle(document.getElementById('ai-connect-open'), '::after').content), /Configuraciones/);
    await page.hover('#ai-usage-open');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('ai-usage-open'), '::after').opacity === '1');
    assert.match(await page.evaluate(() => getComputedStyle(document.getElementById('ai-usage-open'), '::after').content), /Consumo IA/);
    await page.screenshot({ path: path.join(root, 'artifacts', 'consumo-ia-hover.png') });
    await page.screenshot({ path: path.join(root, 'artifacts', 'asistente-ia.png') });
    await page.click('#ai-usage-open'); await page.waitForSelector('#ai-usage-pop:not([hidden])');
    assert.match(await page.textContent('#ai-usage-pop'), /Límite diario[\s\S]*Se restablece a las 00:00[\s\S]*Semanal/);
    // Cada modelo muestra su propia cuota; los de Cloudflare, una compartida.
    const quotaView = await page.evaluate(() => {
      const select = document.getElementById('ai-model'), saved = select.value, seen = {};
      aiUsageNow = structuredClone(aiUsageNow); const base = aiUsageNow.budget[''];
      const part = percent => ({ ...structuredClone(base), percent, day: { ...base.day, percent } });
      Object.assign(aiUsageNow.budget, { 'lumacast|gemini-2.5-flash': part(40), 'lumacast|@cf': part(12) });
      for (const option of select.options) if (option.value.startsWith('lumacast|')) { select.value = option.value; aiUsageChip(aiUsageNow); seen[option.value.slice(9)] = [document.getElementById('ai-ring-text').textContent, document.getElementById('ai-pop-note').textContent]; }
      select.value = saved; return seen;
    });
    assert.equal(quotaView['gemini-2.5-flash'][0], '40%'); assert.match(quotaView['gemini-2.5-flash'][1], /Cuota propia/);
    for (const model of ['@cf/openai/gpt-oss-120b', '@cf/mistralai/mistral-small-3.1-24b-instruct']) { assert.equal(quotaView[model][0], '12%'); assert.match(quotaView[model][1], /compartida: GPT-OSS, Llama y Mistral/); }
    await page.waitForTimeout(500);
    const barBox = await page.evaluate(() => { const fill = document.getElementById('ai-pop-day-bar'), a = fill.getBoundingClientRect(), b = fill.parentElement.getBoundingClientRect(); return { left: a.left - b.left, share: a.width / b.width }; });
    assert.ok(Math.abs(barBox.left) < 1 && Math.abs(barBox.share - 0.12) < 0.01, 'la barra crece desde la izquierda ' + JSON.stringify(barBox));
    await page.screenshot({ path: path.join(root, 'artifacts', 'aro-uso-ia.png') });
    await page.click('#ai-usage-all'); await page.waitForSelector('#ai-usage-dialog[open]');
    const usage = await page.textContent('#ai-usage-dialog');
    assert.match(usage, /quedan 998 de 1000/); assert.match(usage, /herramienta: proponer_reparacion/); assert.match(usage, /lista de modelos/);
    await page.screenshot({ path: path.join(root, 'artifacts', 'uso-ia.png') });
    await page.click('#ai-usage-close');
    const stored = await fs.readFile(path.join(temp, 'ai-usage.json'), 'utf8');
    assert.ok(!stored.includes('sonido') && !stored.includes('gsk_'), 'el registro no guarda mensajes ni claves');
    // Tarea libre en el chat de Inicio: se ve el comando, corre con «Ejecutar» y el resultado vuelve a la IA.
    // Indicador: acciones dicen «Ejecutando tareas…»; preguntas, «Pensando…».
    assert.deepEqual(await page.evaluate(() => [waitText('imprime una página de prueba'), waitText('¿qué es una VPN?'), waitText('[Resultado de la tarea «Crear carpeta»] Terminó bien.')]), ['Ejecutando tareas…', 'Pensando…', 'Pensando…']);
    await page.fill('#ai-input', 'haz una tarea en el pc'); await page.press('#ai-input', 'Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('.ai-msg[data-role=note]')].some(item => item.textContent === 'Ejecutando tareas…'), null, { timeout: 5000 });
    await page.waitForSelector('.ai-task .ai-task-code', { timeout: 30000 });
    assert.match(await page.textContent('.ai-task .ai-task-code'), /PSVersionTable/);
    await page.click('.ai-task button:has-text("Ejecutar")');
    await page.waitForFunction(() => /versión \*?\*?5|versión 5/i.test([...document.querySelectorAll('.ai-msg[data-role=assistant]')].pop()?.textContent || ''), null, { timeout: 30000 });
    assert.match(await page.textContent('#ai-log'), /Resultado de la tarea «Ver la versión de PowerShell»\] Terminó bien/);
    await page.locator('.ai-task').screenshot({ path: path.join(root, 'artifacts', 'tarea-inicio.png') });
    assert.deepEqual(errors, []);
    console.log('OK asistente de IA: chat bajo el avatar, conectar Groq con clave (cifrada), modelos filtrados, herramienta con botón de confirmación, uso por acción y límites del proveedor.');
  } finally {
    await app?.close().catch(() => {}); server.close();
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
