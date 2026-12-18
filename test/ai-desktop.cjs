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
  let chats = 0;
  const server = http.createServer((request, response) => {
    let body = ''; request.on('data', chunk => (body += chunk)); request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      if (request.url === '/models') return response.end(JSON.stringify({ data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }, { id: 'models/gemini-2.5-flash' }] }));
      chats++;
      const input = JSON.parse(body);
      response.setHeader('x-ratelimit-limit-requests', '1000'); response.setHeader('x-ratelimit-remaining-requests', String(1000 - chats));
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
    await page.waitForFunction(() => document.getElementById('ai-connect-open').textContent === 'Conectar IA');
    assert.equal(await page.isVisible('#ai-input'), true, 'el chat está bajo el avatar en Inicio');
    // Sin IA conectada, enviar abre la conexión.
    await page.fill('#ai-input', 'hola'); await page.press('#ai-input', 'Enter');
    await page.waitForSelector('#ai-dialog[open]');
    assert.equal(await page.$$eval('.ai-provider', items => items.length), 4);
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
    assert.match(await page.textContent('#ai-usage-open'), /Uso hoy: 4 · /);
    await page.screenshot({ path: path.join(root, 'artifacts', 'asistente-ia.png') });
    await page.click('#ai-usage-open'); await page.waitForSelector('#ai-usage-dialog[open]');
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
