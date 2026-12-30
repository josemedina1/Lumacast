// Perfil TI empresa (Claude e InsideOps), BIOS y emociones, con servidores locales simulados.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const ai = require('../src/ai'), bios = require('../src/bios'), mood = require('../src/mood');
const { runClaude, listModels } = require('../src/claude');
const { McpClient, cleanUrl, readOnly } = require('../src/mcp-client');

async function serve(handler, run) {
  const server = http.createServer((request, response) => { let body = ''; request.on('data', chunk => (body += chunk)); request.on('end', () => handler(request, response, body ? JSON.parse(body) : null)); }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { return await run(`http://127.0.0.1:${server.address().port}/`); } finally { server.closeAllConnections(); server.close(); }
}
const reply = (content, stop) => ({ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content, stop_reason: stop, usage: { input_tokens: 10, output_tokens: 5 } });

test('Claude: usa herramientas, devuelve su razonamiento intacto y entrega el resultado', async () => {
  const seen = [], thinking = { type: 'thinking', thinking: '', signature: 'firma' };
  const result = await serve((request, response, body) => {
    seen.push({ body, headers: request.headers }); response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(seen.length === 1 ? reply([thinking, { type: 'tool_use', id: 't1', name: 'actualizar_bios', input: {} }], 'tool_use') : reply([{ type: 'text', text: 'Presiona el botón.' }], 'end_turn')));
  }, baseURL => runClaude({ key: 'clave-de-prueba', baseURL, history: [{ role: 'user', content: 'actualiza la bios' }], system: 's', tools: ai.TOOLS, runTool: async name => ({ data: { mostrado: name }, ui: { type: 'task', id: '1' } }) }));
  assert.equal(result.text, 'Presiona el botón.');
  assert.deepEqual(result.steps.map(step => [step.tool, step.ui.type]), [['actualizar_bios', 'task']]);
  assert.equal(seen[0].headers.authorization, 'Bearer clave-de-prueba');
  assert.equal(seen[0].body.tool_choice, undefined); assert.equal(seen[0].body.temperature, undefined);
  assert.deepEqual(seen[1].body.messages[1].content[0], thinking);
  assert.equal(seen[1].body.messages[2].content[0].tool_use_id, 't1');
});

test('Claude: errores en simple y lista de modelos', async () => {
  await serve((request, response) => { response.statusCode = 401; response.setHeader('Content-Type', 'application/json'); response.end('{"type":"error","error":{"type":"authentication_error","message":"x"}}'); },
    baseURL => assert.rejects(listModels({ key: 'k', baseURL }), /rechazó la clave/));
  const models = await serve((request, response) => { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ data: [{ id: 'claude-otro', type: 'model', display_name: 'Otro' }, { id: 'claude-opus-5-6', type: 'model', display_name: 'Claude Opus 5.6' }], has_more: false })); }, baseURL => listModels({ key: 'k', baseURL }));
  assert.equal(models[0].id, 'claude-opus-5-6');
});

test('InsideOps: se conecta con token, lista y llama funciones (JSON y eventos)', async () => {
  const seen = [];
  await serve((request, response, body) => {
    seen.push(body.method); assert.equal(request.headers.authorization, 'Bearer token-de-prueba');
    if (body.method === 'initialize') { response.setHeader('Mcp-Session-Id', 's1'); response.setHeader('Content-Type', 'application/json'); return response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: {} } })); }
    assert.equal(request.headers['mcp-session-id'], 's1');
    if (body.method === 'notifications/initialized') { response.statusCode = 202; return response.end(); }
    response.setHeader('Content-Type', 'text/event-stream');
    const result = body.method === 'tools/list' ? { tools: [{ name: 'buscar_tickets', inputSchema: { type: 'object' } }, { name: 'crear_tickets', inputSchema: { type: 'object' } }, { name: 'nombre malo', inputSchema: { type: 'object' } }] } : { content: [{ type: 'text', text: '3 tickets de ' + body.params.arguments.q }] };
    response.end('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: body.id, result }) + '\n\n');
  }, async url => {
    const client = new McpClient({ url, token: 'token-de-prueba', fetch });
    assert.deepEqual((await client.connect()).map(tool => tool.name), ['buscar_tickets', 'crear_tickets']);
    assert.deepEqual(await client.call('buscar_tickets', { q: 'red' }), { ok: true, text: '3 tickets de red' });
  });
  assert.deepEqual(seen, ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  assert.throws(() => cleanUrl('http://ejemplo.com/mcp'), /https/);
  assert.equal(readOnly({ name: 'listar_espacios' }), true); assert.equal(readOnly({ name: 'cerrar_tickets' }), false);
  assert.equal(readOnly({ name: 'ver_x', annotations: { readOnlyHint: false } }), false);
});

test('BIOS: exige corriente y batería, y solo usa canales oficiales', () => {
  const base = { fabricante: 'LENOVO', modelo: 'X', version: '1.0', enchufado: true, bateria: 80, firmware: [] }, id = '11111111-2222-3333-4444-555555555555';
  assert.match(bios.plan({ ...base, enchufado: false }).blocked, /cargador/);
  assert.match(bios.plan({ ...base, bateria: 20 }).blocked, /30 %/);
  const update = bios.plan({ ...base, bitlocker: true, firmware: [{ id, titulo: 'Lenovo Firmware 1.1' }] });
  assert.equal(update.via, 'windows-update'); assert.equal(update.admin, true);
  assert.match(update.command, /Suspend-BitLocker/); assert.match(update.description, /BitLocker se pausa/);
  assert.ok(update.command.length < 3500);
  assert.equal(bios.plan({ ...base, firmware: [{ id: "x'; malo", titulo: 'x' }] }).via, 'fabricante', 'identificador no válido: se ignora');
  assert.match(bios.plan({ ...base, familia: 'ThinkPad T14' }).command, /Lenovo\.SystemUpdate/);
  assert.match(bios.plan({ ...base, familia: 'LOQ 15' }).command, /AppsFolder\\' \+ \$id/, 'equipo de hogar: Lenovo Vantage');
  assert.equal(bios.plan({ ...base, fabricante: 'ASUSTeK' }).via, 'pagina');
});

test('emociones según el texto', () => {
  for (const [text, expected] of [['hola', 'saludo'], ['muchas gracias', 'feliz'], ['no me funcionó', 'triste'], ['jajaja', 'risa'], ['eres un inútil', 'enojo'], ['actualiza la bios', null], ['instala el super antivirus', null], ['el lol no abre', null], ['[Resultado de la tarea «x»: error]', null]]) assert.equal(mood.moodOf(text), expected, text);
});

test('la IA insiste una vez cuando el modelo se niega o da instrucciones', () => {
  assert.equal(ai.needsPush('actualiza la bios', 'Lo siento, no puedo actualizar la BIOS.'), true);
  assert.equal(ai.needsPush('instala chrome', 'Sigue estos pasos: 1. Abre el navegador'), true);
  assert.equal(ai.needsPush('¿cómo actualizo la bios?', 'Puedes abrir MyASUS'), false);
  assert.equal(ai.needsPush('instala chrome', 'Listo, quedó instalado.'), false);
});
