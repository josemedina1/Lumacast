// Perfiles de TI, actualización de BIOS, emociones e instalación de la VPN, con un servidor local que
// simula a Claude, a InsideOps y al modelo gratis. No actualiza ni instala nada.
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..');

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-perfil-'));
  await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  let free = 0, created = 0; const claude = [];
  const server = http.createServer((request, response) => {
    let body = ''; request.on('data', chunk => (body += chunk)); request.on('end', () => {
      response.setHeader('Content-Type', 'application/json');
      const send = value => response.end(JSON.stringify(value)), input = body ? JSON.parse(body) : {};
      if (request.url === '/mcp') {
        if (input.method === 'initialize') return send({ jsonrpc: '2.0', id: input.id, result: { protocolVersion: '2025-06-18', capabilities: {} } });
        if (!input.id) { response.statusCode = 202; return response.end(); }
        if (input.method === 'tools/list') return send({ jsonrpc: '2.0', id: input.id, result: { tools: [{ name: 'buscar_tickets', description: 'Busca', inputSchema: { type: 'object' } }, { name: 'crear_tickets', description: 'Crea', inputSchema: { type: 'object' } }] } });
        if (input.params.name === 'crear_tickets') created++;
        return send({ jsonrpc: '2.0', id: input.id, result: { content: [{ type: 'text', text: 'ok' }] } });
      }
      if (request.url.startsWith('/v1/models')) return send({ data: [{ id: 'claude-opus-5-6', type: 'model', display_name: 'Claude Opus 5.6' }], has_more: false });
      if (request.url.startsWith('/v1/messages')) {
        claude.push(input); const last = input.messages.at(-1), content = typeof last.content === 'string' ? last.content : '';
        const say = (blocks, stop) => send({ id: 'm', type: 'message', role: 'assistant', model: input.model, content: blocks, stop_reason: stop, usage: { input_tokens: 9, output_tokens: 3 } });
        if (/ticket/.test(content) && !content.startsWith('[')) return say([{ type: 'tool_use', id: 'a', name: 'insideops_buscar_tickets', input: {} }, { type: 'tool_use', id: 'b', name: 'insideops_crear_tickets', input: { titulo: 'Impresora' } }], 'tool_use');
        return say([{ type: 'text', text: 'Respuesta de Claude' }], 'end_turn');
      }
      if (request.url === '/models') return send({ data: [{ id: 'models/gemini-2.5-flash' }] });
      free++; const user = [...input.messages].reverse().find(item => item.role === 'user').content;
      const text = value => send({ choices: [{ message: { role: 'assistant', content: value } }], usage: {} });
      // Primero se niega; con el recordatorio de LumaCast usa la herramienta.
      if (/^actualiza la bios/i.test(user)) return void setTimeout(() => text('Lo siento, no puedo actualizar la BIOS.'), 900);
      if (/^\[LumaCast\]/.test(user) && input.messages.at(-1).role === 'user') return send({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'c', type: 'function', function: { name: 'actualizar_bios', arguments: '{}' } }] } }], usage: {} });
      return text('Listo, presiona el botón.');
    });
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/`, shot = name => ({ path: path.join(root, 'artifacts', name) });
  let app;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_AI_MOCK: base, LUMACAST_BIOS_MOCK: JSON.stringify({ fabricante: 'LENOVO', familia: 'LOQ 15', version: '1.0', enchufado: true, bateria: 90, firmware: [] }) } });
    const page = await app.firstWindow(); page.setDefaultTimeout(20000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('#choose-send:enabled');
    await page.waitForFunction(() => document.getElementById('ai-model').value.startsWith('lumacast|'));
    assert.equal(await page.locator('#ai-profile-chip').count(), 0, 'el perfil se cambia en Configuraciones');
    // BIOS: el modelo gratis se niega, LumaCast insiste y aparece el botón.
    await page.fill('#ai-input', 'actualiza la bios'); await page.press('#ai-input', 'Enter');
    assert.equal(await page.getAttribute('#home .avatar-wrap', 'data-mood'), 'trabajando');
    await page.waitForSelector('.ai-task button:has-text("Abrir Lenovo Vantage")');
    await page.screenshot(shot('perfil-bios.png'));
    await page.click('.ai-task button:has-text("Abrir Lenovo Vantage")');
    await page.waitForFunction(() => document.querySelector('#home .avatar-wrap').dataset.mood === 'listo');
    await page.waitForFunction(() => !aiBusy);
    await page.fill('#ai-input', 'muchas gracias'); await page.press('#ai-input', 'Enter');
    await page.waitForFunction(() => document.querySelector('#home .avatar-wrap').dataset.mood === 'feliz');
    await page.waitForTimeout(350); await page.screenshot(shot('perfil-emocion.png'));
    await page.waitForFunction(() => !aiBusy);
    // Perfil TI empresa: sin Claude no se puede conversar; con Claude e InsideOps, sí.
    await page.click('#page-settings'); await page.click('#menu-profile');
    await page.click('#profile-empresa'); await page.waitForSelector('#profile-company:not([hidden])');
    await page.waitForFunction(() => document.getElementById('profile-empresa').getAttribute('aria-pressed') === 'true');
    await page.fill('#profile-claude-key', 'sk-ant-' + 'prueba0'.repeat(5)); await page.click('#profile-claude button[type=submit]');
    await page.waitForFunction(() => document.getElementById('profile-claude-chip').textContent === 'Conectado');
    await page.fill('#profile-insideops-url', base + 'mcp'); await page.fill('#profile-insideops-token', 'token-de-prueba'); await page.click('#profile-insideops button[type=submit]');
    await page.waitForFunction(() => /2 funciones/.test(document.getElementById('profile-insideops-chip').textContent));
    await page.waitForFunction(() => !document.getElementById('profile-empresa').disabled); await page.locator('#ai-dialog').screenshot(shot('perfil-empresa.png'));
    await page.click('#ai-tab-chats'); assert.doesNotMatch(await page.textContent('#ai-chats-panel'), /bios/, 'los chats del perfil personal no se ven');
    await page.keyboard.press('Escape');
    const before = free;
    await page.fill('#ai-input', 'busca mis tickets y crea uno'); await page.press('#ai-input', 'Enter');
    await page.waitForSelector('.ai-task button:has-text("Confirmar")');
    await page.waitForFunction(() => !aiBusy);
    assert.equal(created, 0, 'crear espera la confirmación');
    await page.click('.ai-task button:has-text("Confirmar")');
    await page.waitForFunction(() => /insideops: crear tickets.*terminó bien/i.test(document.getElementById('ai-log').textContent)); await page.waitForFunction(() => !aiBusy);
    assert.equal(created, 1); assert.equal(free, before, 'nada llegó a los modelos gratis');
    assert.ok(claude[0].tools.some(tool => tool.name === 'insideops_buscar_tickets'));
    for (const file of ['ai-claude.key', 'insideops.key', 'insideops.json']) assert.doesNotMatch(await fs.readFile(path.join(temp, file), 'latin1'), /sk-ant-|token-de-prueba/, file + ' va cifrado');
    // Volver a TI personal recupera sus chats.
    await page.click('#ai-connect-open'); await page.click('#ai-tab-profile'); await page.click('#profile-personal'); await page.waitForFunction(() => document.getElementById('profile-personal').getAttribute('aria-pressed') === 'true');
    await page.click('#ai-tab-chats'); await page.waitForFunction(() => /bios/i.test(document.getElementById('ai-chats-panel').textContent)); await page.keyboard.press('Escape');
    // Instalación de la VPN: muestra el estado y quitar pide confirmar (no se instala ni quita nada).
    await page.evaluate(() => openVpnInstall());
    await page.waitForFunction(() => !document.getElementById('vpn-install-forti').disabled, null, { timeout: 40000 });
    await page.locator('#vpn-install-dialog').screenshot(shot('vpn-instalacion.png'));
    if (await page.getAttribute('#vpn-install-forti', 'data-mode') === 'remove') { await page.click('#vpn-install-forti'); assert.match(await page.textContent('#vpn-install-forti'), /Confirmar/); }
    assert.deepEqual(errors, []);
    console.log('OK perfiles de TI, BIOS con botón, emociones, InsideOps con confirmación e instalación de la VPN.');
  } finally { await app?.close().catch(() => {}); server.closeAllConnections(); server.close(); await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
})().catch(error => { console.error(error); process.exitCode = 1; });
