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
      if (request.url === '/models') return response.end(JSON.stringify({ data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }, { id: 'models/gemini-2.5-flash' }] }));
      chats++; if (request.headers['x-lumacast-install']) installs.add(request.headers['x-lumacast-install']);
      const input = JSON.parse(body);
      response.setHeader('x-ratelimit-limit-requests', '1000'); response.setHeader('x-ratelimit-remaining-requests', String(1000 - chats));
      // «no imprime»: revisa (solo lectura, real), intenta vaciar la cola (sin servicio en la prueba) y responde.
      const lastUser = [...input.messages].reverse().find(item => item.role === 'user');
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
    assert.equal(await page.$$eval('.ai-provider', items => items.length), 5);
    assert.match(await page.textContent('[data-provider="lumacast"]'), /Listo para usar/);
    assert.match(await page.textContent('[data-provider="local"]'), /No instalada|Cerrada|Funcionando|Falta/);
    // Gemini con clave de empresa: queda para todos los usuarios del equipo.
    assert.equal(await page.isChecked('[data-provider="gemini"] .ai-company input'), true);
    await page.fill('[data-provider="gemini"] input[type=password]', 'AIza' + 'E'.repeat(35));
    await page.click('[data-provider="gemini"] button:has-text("Guardar")');
    await page.waitForFunction(() => /todos los usuarios/.test(document.getElementById('ai-dialog-message').textContent));
    assert.match(await page.textContent('[data-provider="gemini"] .osu-chip'), /Clave de empresa/);
    const company = await fs.readFile(path.join(temp, 'ia-empresa.dat'), 'utf8');
    assert.ok(company.length > 20 && !company.includes('AIza'), 'clave de empresa cifrada (DPAPI de equipo)');
    await fs.access(path.join(temp, 'ai-gemini.key')).then(() => assert.fail('no debe quedar como clave personal'), () => {});
    await page.fill('[data-provider="groq"] input', 'gsk_' + 'T'.repeat(52));
    await page.click('[data-provider="groq"] button:has-text("Guardar")');
    await page.waitForFunction(() => /conectado/.test(document.getElementById('ai-dialog-message').textContent));
    await page.screenshot({ path: path.join(root, 'artifacts', 'conectar-ia.png') });
    await page.click('#ai-dialog-close');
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
    assert.deepEqual(await page.$$eval('.ai-bar > *:not([hidden])', items => items.map(item => item.id)), ['ai-usage-open', 'ai-model', 'ai-clear', 'ai-connect-open'], 'el aro va primero, a la izquierda del modelo');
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
    await page.screenshot({ path: path.join(root, 'artifacts', 'aro-uso-ia.png') });
    await page.click('#ai-usage-all'); await page.waitForSelector('#ai-usage-dialog[open]');
    const usage = await page.textContent('#ai-usage-dialog');
    assert.match(usage, /quedan 998 de 1000/); assert.match(usage, /herramienta: proponer_reparacion/); assert.match(usage, /lista de modelos/);
    await page.screenshot({ path: path.join(root, 'artifacts', 'uso-ia.png') });
    await page.click('#ai-usage-close');
    const stored = await fs.readFile(path.join(temp, 'ai-usage.json'), 'utf8');
    assert.ok(!stored.includes('sonido') && !stored.includes('gsk_'), 'el registro no guarda mensajes ni claves');
    assert.deepEqual(errors, []);
    console.log('OK asistente de IA: chat bajo el avatar, conectar Groq con clave (cifrada), modelos filtrados, herramienta con botón de confirmación, uso por acción y límites del proveedor.');
  } finally {
    await app?.close().catch(() => {}); server.close();
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
