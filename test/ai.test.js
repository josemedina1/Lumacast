const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ai = require('../src/ai');

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-ai-'));
const safe = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from('x' + text), decryptString: buffer => buffer.toString().slice(1) };
const reply = (body, status = 200, headers = {}) => ({ ok: status < 400, status, headers: new Map(Object.entries(headers)), json: async () => body });

test('claves por proveedor: formato, cifrado y quitar', () => {
  const keys = new ai.AiKeys({ folder: temp(), crypto: safe });
  assert.throws(() => keys.set('groq', 'abc'), /gsk_/);
  assert.throws(() => keys.set('otro', 'x'), /desconocido/);
  keys.set('groq', 'gsk_' + 'a'.repeat(52));
  assert.equal(keys.has('groq'), true); assert.equal(keys.get('groq'), 'gsk_' + 'a'.repeat(52));
  assert.notEqual(fs.readFileSync(keys.file('groq'), 'utf8'), keys.get('groq'), 'no se guarda en texto plano');
  assert.deepEqual(keys.connected(), ['groq']);
  keys.clear('groq'); assert.equal(keys.has('groq'), false);
});

test('modelos: solo chat de Gemini, sin audio en Groq y solo gratis en OpenRouter', () => {
  assert.deepEqual(ai.filterModels('gemini', { data: [{ id: 'models/gemini-2.5-flash' }, { id: 'models/text-embedding-004' }, { id: 'models/gemini-2.5-flash-preview-tts' }] }).map(m => m.id), ['gemini-2.5-flash']);
  assert.deepEqual(ai.filterModels('groq', { data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'whisper-large-v3' }] }).map(m => m.id), ['llama-3.3-70b-versatile']);
  const or = ai.filterModels('openrouter', { data: [{ id: 'a/b:free', name: 'B (free)', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }, { id: 'a/c', pricing: { prompt: '0.001', completion: '0.002' } }] });
  assert.deepEqual(or, [{ id: 'a/b:free', name: 'B', tools: true, context: undefined }]);
  assert.equal(ai.sortModels('groq', [{ id: 'z', name: 'z', tools: true }, { id: 'llama-3.3-70b-versatile', name: 'l', tools: true }])[0].id, 'llama-3.3-70b-versatile');
});

test('agente: usa una herramienta, mide tokens y registra cada acción (sin guardar texto)', async () => {
  let now = Date.parse('2026-12-18T15:00:00');
  const usage = new ai.UsageLog({ file: path.join(temp(), 'u.json'), now: () => now });
  const bodies = [];
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body); bodies.push(body);
    if (bodies.length === 1) return reply({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'ver_estado_equipo', arguments: '{}' } }] } }], usage: { prompt_tokens: 900, completion_tokens: 20 } }, 200, { 'x-ratelimit-limit-requests': '14400', 'x-ratelimit-remaining-requests': '14399' });
    return reply({ choices: [{ message: { role: 'assistant', content: 'Tu disco está casi lleno.' } }], usage: { prompt_tokens: 1200, completion_tokens: 40 } });
  };
  const tools = [];
  const result = await ai.runAgent({ provider: 'groq', key: 'k', model: 'llama-3.3-70b-versatile', history: [{ role: 'user', content: 'mi pc anda lento' }], fetch, usage, runTool: async name => { tools.push(name); return { data: { disco: 'lleno' } }; } });
  assert.equal(result.text, 'Tu disco está casi lleno.'); assert.deepEqual(tools, ['ver_estado_equipo']);
  assert.equal(bodies[0].messages[0].role, 'system'); assert.ok(bodies[0].tools.length >= 5);
  assert.equal(bodies[1].messages.at(-1).role, 'tool');
  const summary = usage.summary();
  assert.equal(summary.today.requests, 2); assert.equal(summary.today.input, 2100); assert.equal(summary.today.output, 60);
  assert.deepEqual(Object.keys(summary.actions).sort(), ['chat', 'chat (tras herramienta)', 'herramienta: ver_estado_equipo']);
  assert.equal(summary.providers.groq.limits.requestsRemaining, 14399);
  assert.ok(!JSON.stringify(usage.state).includes('lento'), 'el registro no guarda lo que se escribe');
  now += 2 * 86400000; assert.equal(usage.summary().today.requests, 0); assert.equal(usage.summary().week.requests, 2);
});

test('errores: límite gratis agotado, clave rechazada y modelo sin herramientas', async () => {
  const usage = new ai.UsageLog({ file: path.join(temp(), 'u.json') });
  await assert.rejects(ai.complete({ provider: 'gemini', key: 'k', model: 'm', messages: [], fetch: async () => reply({ error: { message: 'quota' } }, 429), usage }), /uso gratis/);
  await assert.rejects(ai.complete({ provider: 'openrouter', key: 'k', model: 'm', messages: [], fetch: async () => reply({}, 401), usage }), /rechazó la clave/);
  let calls = 0;
  const fetch = async (url, options) => { calls++; const body = JSON.parse(options.body); return body.tools ? reply({ error: { message: 'No endpoints found that support tool use' } }, 404) : reply({ choices: [{ message: { content: 'Hola' } }] }); };
  const result = await ai.runAgent({ provider: 'openrouter', key: 'k', model: 'x:free', history: [{ role: 'user', content: 'hola' }], fetch, usage, runTool: async () => ({}) });
  assert.equal(result.text, 'Hola'); assert.equal(result.tools, false); assert.equal(calls, 2);
  assert.equal(usage.summary().today.errors, 3);
});

test('cuota por modelo: cada Gemini la suya y los modelos de Cloudflare una compartida', async () => {
  let now = Date.parse('2026-12-22T15:00:00Z');
  const file = path.join(temp(), 'u.json'), usage = new ai.UsageLog({ file, now: () => now });
  const add = (model, times, extra) => { for (let i = 0; i < times; i++) usage.add({ provider: 'lumacast', model, action: 'chat', ok: true, ...extra }); };
  add('gemini-flash-lite-latest', 50); add('@cf/openai/gpt-oss-120b', 20); add('@cf/meta/llama-3.3-70b-instruct-fp8-fast', 5);
  add('—', 9, { action: 'lista de modelos' }); add('gemini-flash-lite-latest', 7, { tool: true });
  const { budget } = usage.summary();
  assert.equal(budget['lumacast|gemini-flash-lite-latest'].percent, 20);
  assert.equal(budget['lumacast|@cf'].day.used, 25); assert.equal(budget[''].percent, 0);
  assert.equal(budget['lumacast|—'], undefined, 'la lista de modelos no gasta cuota');
  assert.equal(usage.budget('lumacast', 'gemini-flash-latest').percent, 0);
  // El límite por minuto no agota el día; el aviso «por hoy» sí, hasta las 00:00 UTC y también al reabrir.
  const ask = (model, message) => assert.rejects(ai.complete({ provider: 'lumacast', key: 'k', model, messages: [], usage, fetch: async () => reply({ error: { message } }, 429) }), /uso gratis/);
  await ask('@cf/openai/gpt-oss-20b', 'Demasiadas solicitudes seguidas: espera un minuto.');
  assert.equal(usage.budget('lumacast', '@cf/openai/gpt-oss-120b').reached, null);
  await ask('@cf/openai/gpt-oss-20b', 'Se acabó el uso gratis de los modelos de LumaCast por hoy.');
  const spent = new ai.UsageLog({ file, now: () => now }).budget('lumacast', '@cf/mistralai/mistral-small-3.1-24b-instruct');
  assert.equal(spent.percent, 100); assert.equal(spent.reached, 'cupo'); assert.equal(spent.day.resetsAt, Date.parse('2026-12-23T00:00:00Z'));
  assert.equal(usage.budget('lumacast', 'gemini-flash-lite-latest').reached, null);
  now = Date.parse('2026-12-23T00:00:01Z'); assert.equal(usage.budget('lumacast', '@cf/openai/gpt-oss-20b').spent, false);
});

test('OpenRouter: PKCE S256', () => {
  const { verifier, challenge } = ai.pkce();
  assert.match(verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(challenge, require('node:crypto').createHash('sha256').update(verifier).digest('base64url'));
});

test('cada herramienta de la IA tiene nivel y los arreglos son de una lista cerrada', () => {
  const ai = require('../src/ai');
  for (const tool of ai.TOOLS) assert.ok(ai.TOOL_LEVEL[tool.function.name], 'sin nivel: ' + tool.function.name);
  assert.ok(!ai.QUICK_REPAIRS.some(id => ['network', 'windows-update', 'system-files'].includes(id)), 'las reparaciones grandes siguen con botón');
  const service = ai.TOOLS.find(tool => tool.function.name === 'reiniciar_servicio').function.parameters.properties.servicio.enum;
  assert.ok(!service.some(name => /defend|firewall|mpssvc|sense/i.test(name)), 'nunca servicios de seguridad');
  assert.match(ai.SYSTEM_PROMPT, /proponer_reparacion/);
});

test('agentes: el enrutador elige al especialista y cada uno recibe solo sus herramientas', () => {
  const pick = text => ai.pickAgent([{ role: 'user', content: text }]);
  assert.equal(pick('imprime una página de prueba'), 'impresoras');
  assert.equal(pick('mi internet está lento'), 'red');
  assert.equal(pick('no me conecta la VPN'), 'red');
  assert.equal(pick('reinicia mi OneDrive'), 'office');
  assert.equal(pick('mi pc anda lento'), 'equipo');
  assert.equal(pick('crea una carpeta en el escritorio'), 'tareas');
  assert.equal(pick('hola, ¿qué puedes hacer?'), 'general');
  // Seguimiento corto: sigue el agente que venía atendiendo (y los resultados de tareas no cuentan).
  assert.equal(ai.pickAgent([{ role: 'user', content: 'mi impresora no imprime' }, { role: 'assistant', content: '...' }, { role: 'user', content: '[Resultado de la tarea «x»] Terminó bien.' }, { role: 'user', content: 'sí, hazlo' }]), 'impresoras');
  for (const id of Object.keys(ai.AGENTS)) {
    const setup = ai.agentSetup(id), names = setup.tools.map(tool => tool.function.name);
    assert.ok(names.length <= 30, id + ': hasta 30 herramientas');
    if (id !== 'general') { assert.ok(names.includes('derivar'), id + ' puede derivar'); assert.ok(names.includes('ejecutar_tarea'), id + ' puede proponer tareas'); assert.match(setup.prompt, new RegExp(ai.AGENTS[id].name)); }
    for (const name of names) assert.ok(name === 'derivar' || ai.TOOL_LEVEL[name], id + ': herramienta desconocida ' + name);
  }
});

test('agentes: derivar cambia de especialista y sus herramientas en la misma respuesta', async () => {
  const bodies = [];
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body); bodies.push(body);
    if (bodies.length === 1) return reply({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'd1', type: 'function', function: { name: 'derivar', arguments: '{"agente":"impresoras"}' } }] } }] });
    if (bodies.length === 2) return reply({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'p1', type: 'function', function: { name: 'ver_impresoras', arguments: '{}' } }] } }] });
    return reply({ choices: [{ message: { content: 'Tu impresora está lista.' } }] });
  };
  const ran = [];
  const result = await ai.runAgent({ provider: 'groq', key: 'k', model: 'm', history: [{ role: 'user', content: 'reinicia mi OneDrive' }], fetch, runTool: async name => { ran.push(name); return { data: {} }; } });
  assert.deepEqual(result.agents, ['office', 'impresoras']); assert.equal(result.agentName, 'Impresoras');
  assert.ok(!bodies[0].tools.some(tool => tool.function.name === 'ver_impresoras'));
  assert.ok(bodies[1].tools.some(tool => tool.function.name === 'ver_impresoras'));
  assert.match(bodies[1].messages[0].content, /agente «Impresoras»/);
  assert.deepEqual(ran, ['ver_impresoras'], 'derivar no llega a las herramientas del equipo');
  assert.deepEqual(result.steps.map(step => step.tool), ['ver_impresoras']);
});

test('modelos: ante el límite pasa al siguiente modelo conectado sin repetir herramientas', async () => {
  const calls = [];
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body); calls.push(body.model);
    if (calls.length === 1) return reply({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'q1', type: 'function', function: { name: 'imprimir_pagina_prueba', arguments: '{}' } }] } }] });
    if (body.model !== 'llama') return reply({ error: { message: 'quota' } }, 429);
    return reply({ choices: [{ message: { content: 'Listo, se imprimió.' } }] });
  };
  const ran = [];
  const result = await ai.runAgent({ provider: 'lumacast', key: 'id', model: 'gemini-x', history: [{ role: 'user', content: 'imprime una página de prueba' }], fetch, runTool: async name => { ran.push(name); return { data: { ok: true } }; }, fallbacks: [{ provider: 'lumacast', model: 'gemini-x' }, { provider: 'lumacast', model: '@cf/openai/gpt-oss-120b' }, { provider: 'groq', key: 'k', model: 'llama' }] });
  assert.equal(result.text, 'Listo, se imprimió.');
  assert.deepEqual(ran, ['imprimir_pagina_prueba'], 'la impresión no se repite');
  // El mismo modelo no se repite; otro modelo del servidor de LumaCast sí (otro cupo), y luego Groq.
  assert.deepEqual(calls, ['gemini-x', 'gemini-x', '@cf/openai/gpt-oss-120b', 'llama']);
  assert.equal(result.provider, 'groq');
  assert.deepEqual(result.switched.map(item => [item.from, item.to]), [['Gemini', 'GPT-OSS 120B (el más capaz)'], ['GPT-OSS 120B (el más capaz)', 'Groq']]);
  // Sin otros modelos, el error llega al usuario; los rechazos por herramientas no cambian de modelo.
  await assert.rejects(ai.runAgent({ provider: 'groq', key: 'k', model: 'm', history: [{ role: 'user', content: 'hola' }], fetch: async () => reply({}, 429), runTool: async () => ({}) }), /uso gratis/);
  assert.equal(ai.canFallback({ status: 429 }), true); assert.equal(ai.canFallback({ status: 503 }), true); assert.equal(ai.canFallback({}), true);
  assert.equal(ai.canFallback({ status: 400, toolsUnsupported: true }), false);
});
