// Servidor de Gemini (server/gemini/worker.js) con fetch de Gemini simulado: nunca llama a Google.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'server', 'gemini', 'worker.js')).href);
const ID = '0f8b6c1e-2d3a-4b5c-9d7e-123456789abc';
const post = (body, headers = {}) => new Request('https://x.workers.dev/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-lumacast-install': ID, 'cf-connecting-ip': '10.0.0.' + Math.random(), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('servidor de Gemini: pasa la conversación con la clave secreta y acota el pedido', async () => {
  const worker = (await load()).default;
  const original = global.fetch; const sent = [];
  global.fetch = async (url, options) => { sent.push({ url, options }); return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'Hola' } }], usage: { prompt_tokens: 10, completion_tokens: 2 } }), { status: 200 }); };
  try {
    const env = { GEMINI_API_KEY: 'secreta' };
    const models = await (await worker.fetch(new Request('https://x.workers.dev/v1/models'), env)).json();
    assert.deepEqual(models.data.map(m => m.id), ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.5-flash-lite']);
    const response = await worker.fetch(post({ model: 'gemini-ultra-caro', messages: [{ role: 'user', content: 'hola' }], max_tokens: 99999, tools: [{ type: 'function', function: { name: 'x' } }], extra: 'no' }), env);
    assert.equal(response.status, 200); assert.equal((await response.json()).choices[0].message.content, 'Hola');
    assert.match(sent[0].url, /generativelanguage\.googleapis\.com\/v1beta\/openai\/chat\/completions$/);
    assert.equal(sent[0].options.headers.Authorization, 'Bearer secreta');
    const body = JSON.parse(sent[0].options.body);
    assert.equal(body.model, 'gemini-flash-lite-latest', 'solo modelos permitidos'); assert.equal(body.max_tokens, 1500); assert.equal(body.extra, undefined); assert.equal(body.tools.length, 1);
    // Sin identificador de LumaCast, mal formado o sin clave: rechazado sin llamar a Google.
    assert.equal((await worker.fetch(post({ messages: [{ role: 'user', content: 'x' }] }, { 'x-lumacast-install': '' }), env)).status, 401);
    assert.equal((await worker.fetch(post('{malo'), env)).status, 400);
    assert.equal((await worker.fetch(post({ messages: [{ role: 'hacker', content: 'x' }] }), env)).status, 400);
    assert.equal((await worker.fetch(post('x'.repeat(260 * 1024)), env)).status, 413);
    assert.equal((await worker.fetch(post({ messages: [{ role: 'user', content: 'x' }] }), {})).status, 503);
    assert.equal((await worker.fetch(new Request('https://x.workers.dev/otra'), env)).status, 404);
    assert.equal(sent.length, 1);
  } finally { global.fetch = original; }
});

test('servidor de Gemini: límite por equipo y errores de Google sin filtrar la clave', async () => {
  const worker = (await load()).default;
  const original = global.fetch; let status = 200;
  global.fetch = async () => new Response(status === 403 ? '{"error":{"message":"API key not valid AIzaSECRETA"}}' : '{"choices":[]}', { status });
  try {
    const env = { GEMINI_API_KEY: 'k', PER_INSTALL: { count: 0, async limit() { return { success: ++this.count <= 2 }; } }, PER_IP: { async limit() { return { success: true }; } } };
    const message = { messages: [{ role: 'user', content: 'x' }] };
    assert.equal((await worker.fetch(post(message), env)).status, 200);
    assert.equal((await worker.fetch(post(message), env)).status, 200);
    const limited = await worker.fetch(post(message), env); assert.equal(limited.status, 429); assert.match((await limited.json()).error.message, /espera un minuto/);
    env.PER_INSTALL = { async limit() { return { success: true }; } };
    status = 403; const bad = await worker.fetch(post(message), env); const text = await bad.text();
    assert.equal(bad.status, 502); assert.ok(!text.includes('AIza'), 'no se filtra la clave');
    status = 429; assert.match((await (await worker.fetch(post(message), env)).json()).error.message, /uso gratis/);
  } finally { global.fetch = original; }
});

test('servidor de Gemini: si un modelo está saturado prueba el siguiente', async () => {
  const worker = (await load()).default;
  const original = global.fetch; const models = [];
  global.fetch = async (url, options) => { const model = JSON.parse(options.body).model; models.push(model); return model === 'gemini-flash-lite-latest' ? new Response('{"error":{"message":"high demand"}}', { status: 503 }) : new Response('{"choices":[{"message":{"content":"ok"}}]}', { status: 200 }); };
  try {
    const response = await worker.fetch(post({ messages: [{ role: 'user', content: 'x' }] }), { GEMINI_API_KEY: 'k' });
    assert.equal(response.status, 200); assert.deepEqual(models, ['gemini-flash-lite-latest', 'gemini-flash-latest']);
  } finally { global.fetch = original; }
});

test('servidor de Gemini: un modelo que no responde a tiempo pasa al siguiente', async () => {
  const worker = (await load()).default;
  const original = global.fetch; const models = [];
  global.fetch = (url, options) => { const model = JSON.parse(options.body).model; models.push(model); if (models.length === 1) return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('timeout')))); return Promise.resolve(new Response('{"choices":[{"message":{"content":"ok"}}]}')); };
  try {
    const response = await worker.fetch(post({ messages: [{ role: 'user', content: 'x' }] }), { GEMINI_API_KEY: 'k', ATTEMPT_MS: 50 });
    assert.equal(response.status, 200); assert.equal(models.length, 2);
  } finally { global.fetch = original; }
});

test('servidor de LumaCast: modelos gratis de Workers AI sin clave, con herramientas', async () => {
  const worker = (await load()).default;
  const original = global.fetch; global.fetch = async () => { throw new Error('no debe llamar a Google'); };
  try {
    const runs = [];
    const AI = { async run(model, input) {
      runs.push({ model, input });
      if (model.includes('mistral')) return { response: null, tool_calls: [{ name: 'ver_impresoras', arguments: {} }], usage: { prompt_tokens: 5 } };
      if (model.endsWith('oss-20b')) throw new Error('4006: you have used up your daily free allocation of 10,000 neurons');
      return { choices: [{ message: { role: 'assistant', content: 'Hola' } }] };
    } };
    const env = { AI, PER_INSTALL: { async limit() { return { success: true }; } }, PER_IP: { async limit() { return { success: true }; } } };
    const models = await (await worker.fetch(new Request('https://x.workers.dev/v1/models'), env)).json();
    assert.ok(models.data.some(model => model.id === '@cf/openai/gpt-oss-120b' && model.owned_by === 'openai'));
    assert.ok(!(await (await worker.fetch(new Request('https://x.workers.dev/v1/models'), {})).json()).data.some(model => model.id.startsWith('@cf/')), 'sin binding no se ofrecen');
    // Sin clave de Gemini también funcionan; la respuesta vuelve en formato OpenAI.
    const ok = await (await worker.fetch(post({ model: '@cf/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'hola' }] }), env)).json();
    assert.equal(ok.choices[0].message.content, 'Hola');
    const tools = await (await worker.fetch(post({ model: '@cf/mistralai/mistral-small-3.1-24b-instruct', messages: [{ role: 'user', content: 'impresora' }, { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'x', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'a', content: '{}' }], tools: [{ type: 'function', function: { name: 'ver_impresoras' } }] }), env)).json();
    assert.equal(tools.choices[0].message.tool_calls[0].function.name, 'ver_impresoras');
    assert.equal(tools.choices[0].message.tool_calls[0].function.arguments, '{}');
    assert.equal(runs[1].input.messages[1].content, '', 'contenido vacío en vez de null');
    assert.equal(runs[1].input.tools.length, 1);
    const spent = await worker.fetch(post({ model: '@cf/openai/gpt-oss-20b', messages: [{ role: 'user', content: 'x' }] }), env);
    assert.equal(spent.status, 429); assert.match((await spent.json()).error.message, /uso gratis/);
    assert.equal((await worker.fetch(post({ model: '@cf/openai/gpt-oss-120b', messages: [{ role: 'user', content: 'x' }] }), { PER_INSTALL: env.PER_INSTALL, PER_IP: env.PER_IP })).status, 503);
  } finally { global.fetch = original; }
});
