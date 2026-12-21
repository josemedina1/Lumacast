// Servidor de Gemini para LumaCast (Cloudflare Workers, plan gratis).
// LumaCast le envía la conversación y este servidor la pasa a Gemini con UNA clave guardada como
// secreto en Cloudflare (GEMINI_API_KEY). La clave nunca está en GitHub ni en los PC.
// Protección contra abusos: solo modelos permitidos, tamaño y tokens acotados, y límite de
// solicitudes por equipo y por IP (bindings de rate limiting de wrangler.toml).
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/openai/';
export const GEMINI_MODELS = ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.5-flash-lite'];
// Modelos gratis de Cloudflare Workers AI (binding «AI» de wrangler.toml): sin clave de nadie;
// usan el cupo gratis diario de la cuenta de Cloudflare. Todos aceptan herramientas.
// (Probados con herramientas de LumaCast en dos vueltas; Llama 4 no llama herramientas de verdad y
// Qwen 3 fue retirado por Cloudflare.)
export const FREE_MODELS = {
  '@cf/openai/gpt-oss-120b': 'openai',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': 'meta',
  '@cf/mistralai/mistral-small-3.1-24b-instruct': 'mistral',
  '@cf/openai/gpt-oss-20b': 'openai'
};
export const MODELS = [...GEMINI_MODELS, ...Object.keys(FREE_MODELS)];
const MAX_BODY = 256 * 1024, MAX_TOKENS = 1500;

const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const fail = (status, message) => json({ error: { message, code: status } }, status);

// Límite de respaldo dentro del mismo proceso si no hay binding (desarrollo local).
const memory = new Map();
async function allowed(binding, key, limit) {
  if (!key) return false;
  if (binding?.limit) return (await binding.limit({ key })).success;
  const now = Date.now(), list = (memory.get(key) || []).filter(time => now - time < 60000);
  if (list.length >= limit) return false;
  list.push(now); memory.set(key, list); return true;
}

export function cleanBody(input) {
  if (!input || !Array.isArray(input.messages) || !input.messages.length || input.messages.length > 80) return null;
  const messages = input.messages.filter(message => ['system', 'user', 'assistant', 'tool'].includes(message?.role));
  if (messages.length !== input.messages.length) return null;
  const body = { model: MODELS.includes(input.model) ? input.model : GEMINI_MODELS[0], messages, max_tokens: Math.min(Number(input.max_tokens) || 900, MAX_TOKENS) };
  if (typeof input.temperature === 'number') body.temperature = Math.max(0, Math.min(1.5, input.temperature));
  if (Array.isArray(input.tools) && input.tools.length <= 30) body.tools = input.tools;
  return body;
}

// Workers AI: la conversación (con herramientas) va en formato OpenAI y la respuesta vuelve en ese
// formato, venga como venga (los modelos nuevos ya responden «choices»; los otros «response/tool_calls»).
export function freeReply(result, model) {
  if (Array.isArray(result?.choices)) return { ...result, model };
  const calls = (Array.isArray(result?.tool_calls) ? result.tool_calls : []).map((call, index) => {
    const name = call.name || call.function?.name || '', args = call.arguments ?? call.function?.arguments ?? {};
    return { id: call.id || 'call_' + index, type: 'function', function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) } };
  }).filter(call => call.function.name);
  const content = typeof result?.response === 'string' ? result.response : result?.response == null ? '' : JSON.stringify(result.response);
  return { object: 'chat.completion', model, choices: [{ index: 0, message: { role: 'assistant', content, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: calls.length ? 'tool_calls' : 'stop' }], usage: result?.usage || {} };
}
async function runFree(env, body) {
  if (!env.AI?.run) return fail(503, 'Los modelos gratis aún no están activos en el servidor.');
  try {
    const input = { messages: body.messages.map(message => ({ ...message, content: typeof message.content === 'string' ? message.content : message.content == null ? '' : JSON.stringify(message.content) })), max_tokens: body.max_tokens };
    if (typeof body.temperature === 'number') input.temperature = body.temperature;
    if (body.tools) input.tools = body.tools;
    const result = await env.AI.run(body.model, input);
    return json(freeReply(result, body.model));
  } catch (error) {
    const text = String(error?.message || error);
    console.log('Workers AI', body.model, text.slice(0, 300));
    // 4006: se acabó el cupo gratis diario de Workers AI.
    if (/4006|daily free allocation|neurons/i.test(text)) return fail(429, 'Se acabó el uso gratis de los modelos de LumaCast por hoy.');
    if (/5028|5007|deprecated|no such model/i.test(text)) return fail(410, 'Este modelo gratis ya no está disponible: elige otro.');
    if (/429|rate limit|capacity|overloaded/i.test(text)) return fail(503, 'El modelo gratis está saturado en este momento: intenta de nuevo en un rato.');
    return fail(502, 'El modelo gratis no pudo responder.');
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/v1/models')) return json({ object: 'list', data: [...GEMINI_MODELS.map(id => ({ id, object: 'model', owned_by: 'google' })), ...(env.AI ? Object.entries(FREE_MODELS).map(([id, owner]) => ({ id, object: 'model', owned_by: owner })) : [])] });
    if (request.method !== 'POST' || url.pathname !== '/v1/chat/completions') return fail(404, 'No encontrado.');
    const install = request.headers.get('x-lumacast-install') || '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(install)) return fail(401, 'Solicitud no reconocida.');
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (!(await allowed(env.PER_INSTALL, 'i:' + install, 12)) || !(await allowed(env.PER_IP, 'a:' + ip, 40))) return fail(429, 'Demasiadas solicitudes seguidas: espera un minuto.');
    const text = await request.text();
    if (text.length > MAX_BODY) return fail(413, 'La conversación es demasiado larga: empieza una nueva.');
    let body; try { body = cleanBody(JSON.parse(text)); } catch { body = null; }
    if (!body) return fail(400, 'Solicitud no válida.');
    if (FREE_MODELS[body.model]) return runFree(env, body);
    if (!env.GEMINI_API_KEY) return fail(503, 'El servidor de Gemini aún no tiene su clave configurada.');
    // Si el modelo está saturado (503/500) o tarda más de 25 s, se prueba el siguiente modelo permitido.
    const order = [body.model, ...GEMINI_MODELS.filter(model => model !== body.model)];
    let response = null, data = '';
    for (const model of order) {
      try {
        response = await fetch(GEMINI + 'chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + env.GEMINI_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, model }), signal: AbortSignal.timeout(env.ATTEMPT_MS || 25000) });
        data = await response.text();
      } catch { response = null; continue; }
      if (response.status !== 503 && response.status !== 500) break;
    }
    if (!response || response.status === 503 || response.status === 500) return fail(503, 'Gemini está saturado en este momento: intenta de nuevo en un rato.');
    // Nunca se devuelve información de la clave: solo la respuesta de Gemini o un error genérico.
    if (response.status === 401 || response.status === 403) return fail(502, 'El servidor de Gemini tiene un problema con su clave.');
    if (response.status === 400) {
      let message = ''; try { const parsed = JSON.parse(data); message = (Array.isArray(parsed) ? parsed[0] : parsed)?.error?.message || ''; } catch {}
      return fail(400, String(message || 'Gemini rechazó la solicitud.').replace(/AIza[0-9A-Za-z_-]+/g, '').slice(0, 300));
    }
    if (response.status === 429) return fail(429, 'Se acabó el uso gratis de Gemini por ahora.');
    return new Response(data, { status: response.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
};
