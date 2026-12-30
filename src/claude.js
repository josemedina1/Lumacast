// Claude (Anthropic) para el perfil «TI empresa», con el SDK oficial. Se usa con la clave de API de la
// empresa (se paga por uso en console.anthropic.com; no es la suscripción de claude.ai).
const Anthropic = require('@anthropic-ai/sdk');

const DEFAULT_MODEL = 'claude-opus-5-6';
const ROUNDS = 12;
const client = ({ key, fetch, baseURL }) => new Anthropic({ apiKey: key, authToken: null, fetch, maxRetries: 2, timeout: 5 * 60 * 1000, ...(baseURL ? { baseURL } : {}) });

// Mensaje simple para el usuario según el tipo de error del SDK (sin detalles técnicos).
function friendly(error) {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return Object.assign(new Error('Claude rechazó la clave. Revísala en Configuraciones › Perfil.'), { status: error.status });
  if (error instanceof Anthropic.NotFoundError) return Object.assign(new Error('Ese modelo de Claude no está disponible con esta clave.'), { status: 404 });
  if (error instanceof Anthropic.RateLimitError) return Object.assign(new Error('Claude llegó a su límite por ahora. Espera un minuto y vuelve a intentar.'), { status: 429 });
  if (error instanceof Anthropic.APIConnectionError) return new Error('No se pudo conectar con Claude. Revisa la conexión a internet.');
  if (error instanceof Anthropic.APIError) return Object.assign(new Error(/credit balance/i.test(error.message) ? 'La cuenta de Claude no tiene saldo: cárgalo en console.anthropic.com.' : 'Claude: ' + String(error.message).slice(0, 180)), { status: error.status });
  return error;
}

async function listModels(options) {
  try {
    const list = [];
    for await (const model of client(options).models.list({ limit: 50 })) { list.push({ id: model.id, name: model.display_name || model.id, tools: true, family: 'Claude' }); if (list.length >= 50) break; }
    const rank = model => (model.id === DEFAULT_MODEL ? 0 : 1);
    return list.filter(model => /^claude-/.test(model.id)).sort((a, b) => rank(a) - rank(b)).slice(0, 12);
  } catch (error) { throw friendly(error); }
}

// Las herramientas de LumaCast están en el formato de OpenAI: aquí se pasan al de Claude.
const toClaudeTool = tool => ({ name: tool.function.name, description: tool.function.description, input_schema: tool.function.parameters });

// Conversación con herramientas. El historial solo se agrega (nunca se edita): Claude exige que sus
// bloques de razonamiento vuelvan intactos dentro del mismo pedido.
async function runClaude({ key, model = DEFAULT_MODEL, history, system, tools, runTool, usage, fetch, baseURL }) {
  const api = client({ key, fetch, baseURL }), steps = [];
  const messages = history.slice(-16).map(({ role, content }) => ({ role, content }));
  while (messages.length && messages[0].role !== 'user') messages.shift();
  const done = text => ({ text, steps, tools: true, provider: 'claude', model, switched: [], agent: 'general', agentName: 'Claude', agents: ['general'] });
  for (let round = 0; round < ROUNDS; round++) {
    const started = Date.now(), action = round === 0 ? 'chat' : 'chat (tras herramienta)';
    let response;
    try {
      response = await api.beta.messages.create({
        model, max_tokens: 16000, system, messages, tools: tools.map(toClaudeTool),
        output_config: { effort: 'medium' }, cache_control: { type: 'ephemeral' },
        // Si un filtro de seguridad rechaza un pedido normal de soporte, Anthropic lo responde con otro Claude.
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'
      });
    } catch (error) {
      usage?.add({ provider: 'claude', model, action, ok: false, ms: Date.now() - started, status: error.status || 0 });
      throw friendly(error);
    }
    const spent = response.usage || {};
    usage?.add({ provider: 'claude', model, action, ok: true, ms: Date.now() - started, status: 200, output: spent.output_tokens || 0, input: (spent.input_tokens || 0) + (spent.cache_read_input_tokens || 0) + (spent.cache_creation_input_tokens || 0) });
    const text = response.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
    if (response.stop_reason === 'refusal') return done('Claude no puede ayudar con ese pedido.');
    const calls = response.content.filter(block => block.type === 'tool_use');
    if (response.stop_reason !== 'tool_use' || !calls.length) return done(text || 'No tengo una respuesta para eso.');
    messages.push({ role: 'assistant', content: response.content });
    const results = [];
    for (const call of calls) {
      let result;
      try { result = await runTool(call.name, call.input || {}); } catch (error) { result = { error: error.message }; }
      const failed = !!(result?.error || result?.data?.error);
      steps.push({ tool: call.name, args: call.input || {}, ui: result?.ui || null });
      usage?.add({ provider: 'claude', model, action: 'herramienta: ' + call.name, tool: true, ok: !failed, ms: 0, input: 0, output: 0 });
      const content = JSON.stringify(result?.data ?? result);
      results.push({ type: 'tool_result', tool_use_id: call.id, content: content.length > 30000 ? content.slice(0, 30000) + ' [resultado cortado: pide menos datos o usa filtros]' : content, ...(failed ? { is_error: true } : {}) });
    }
    messages.push({ role: 'user', content: results });
  }
  return done('La tarea necesitó demasiados pasos y la detuve aquí. Dime «sigue» para continuar.');
}

module.exports = { DEFAULT_MODEL, runClaude, listModels, toClaudeTool, friendly };
