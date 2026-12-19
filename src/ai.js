// Asistente de IA de LumaCast: Google Gemini, Groq y OpenRouter (planes gratis), con la API
// compatible con OpenAI de cada uno. Las claves se guardan cifradas por equipo (safeStorage) y
// nunca van al repositorio. El agente solo puede usar las herramientas de LumaCast de abajo; lo que
// cambia el equipo lo confirma el usuario con un botón. El registro de uso guarda conteos (tokens,
// solicitudes, tiempos), nunca lo que se escribe.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Dirección del servidor de Gemini de LumaCast (server/gemini). Vacío = aún no publicado.
const GEMINI_SERVER = 'https://lumacast-gemini.lumacast.workers.dev';
const PROVIDERS = {
  lumacast: {
    name: 'Gemini', base: GEMINI_SERVER ? GEMINI_SERVER.replace(/\/?$/, '/') + 'v1/' : '', keyless: true, server: true, preferred: ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.5-flash-lite'],
    privacy: 'Listo para usar: sin cuenta ni clave. Usa el servidor de Gemini de LumaCast; el cupo gratis es compartido entre todos y Google puede usar lo que se escribe para mejorar sus productos. No escribas contraseñas ni datos sensibles.'
  },
  gemini: {
    name: 'Gemini con tu clave', company: true, base: 'https://generativelanguage.googleapis.com/v1beta/openai/', keyUrl: 'https://aistudio.google.com/apikey',
    keyPattern: /^(AIza[0-9A-Za-z_-]{30,45}|AQ\.[0-9A-Za-z_.-]{30,200})$/, keyHint: 'empieza con «AIza» o «AQ.»', preferred: ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite'],
    privacy: 'Los usuarios no necesitan cuenta: TI crea una sola clave gratis en Google AI Studio con la cuenta de la empresa y la pega aquí, una vez por equipo. En el plan gratis, Google puede usar lo que se escribe para mejorar sus productos: no escribas contraseñas ni datos de clientes.'
  },
  groq: {
    name: 'Groq', base: 'https://api.groq.com/openai/v1/', keyUrl: 'https://console.groq.com/keys',
    keyPattern: /^gsk_[A-Za-z0-9]{40,64}$/, keyHint: 'empieza con «gsk_»', preferred: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'llama-3.1-8b-instant'],
    privacy: 'Groq no usa lo que escribes para entrenar modelos, según sus condiciones.'
  },
  local: {
    name: 'IA local (en este equipo)', base: 'http://127.0.0.1:11434/v1/', keyless: true, local: true, preferred: ['qwen3:4b', 'qwen3:1.7b'],
    privacy: 'Sin cuenta y sin límites: todo queda en este equipo. Usa memoria mientras responde; se recomienda con 16 GB de RAM.'
  },
  openrouter: {
    name: 'OpenRouter', base: 'https://openrouter.ai/api/v1/', keyUrl: 'https://openrouter.ai/settings/keys', oauth: true,
    keyPattern: /^sk-or-[A-Za-z0-9-]{20,100}$/, keyHint: 'empieza con «sk-or-»', preferred: [],
    privacy: 'Solo se usan modelos gratis («:free»). Algunos proveedores de esos modelos pueden guardar lo que escribes; no escribas datos sensibles.'
  }
};
const providerOf = id => { const provider = PROVIDERS[id]; if (!provider) throw new Error('Proveedor de IA desconocido.'); return provider; };

class AiKeys {
  constructor({ folder, crypto: safe }) { Object.assign(this, { folder, safe }); }
  file(id) { providerOf(id); return path.join(this.folder, 'ai-' + id + '.key'); }
  has(id) { try { return fs.statSync(this.file(id)).size > 0; } catch { return false; } }
  get(id) { try { return this.safe.decryptString(fs.readFileSync(this.file(id))).trim() || null; } catch { return null; } }
  set(id, key) {
    const value = String(key || '').trim(), provider = providerOf(id);
    if (!provider.keyPattern.test(value)) throw new Error(`La clave de ${provider.name} no tiene un formato válido (${provider.keyHint}).`);
    if (!this.safe.isEncryptionAvailable()) throw new Error('Windows no permite cifrar la clave en este equipo.');
    fs.mkdirSync(this.folder, { recursive: true });
    fs.writeFileSync(this.file(id), this.safe.encryptString(value));
  }
  clear(id) { try { fs.rmSync(this.file(id), { force: true }); } catch {} }
  connected() { return Object.keys(PROVIDERS).filter(id => !PROVIDERS[id].keyless && this.has(id)); }
}

// ---- Registro de uso (solo números) ----
const DAY = 86400000;
// Tope de uso por equipo (solicitudes al proveedor), diario y semanal (la semana parte el lunes).
// Con Gemini de LumaCast el cupo gratis es compartido: el tope evita que un equipo lo agote.
const LIMITS = { lumacast: { day: 250, week: 1200 }, default: { day: 250, week: 1200 } };
const dayStart = time => { const date = new Date(time); date.setHours(0, 0, 0, 0); return date.getTime(); };
const weekStart = time => { const date = new Date(dayStart(time)); date.setDate(date.getDate() - ((date.getDay() + 6) % 7)); return date.getTime(); };
function budgetOf(entries, limits, id, now) {
  const cap = LIMITS[id] || LIMITS.default;
  const count = since => entries.filter(item => item.provider === id && !item.tool && item.time >= since).length;
  const nextDay = new Date(dayStart(now)); nextDay.setDate(nextDay.getDate() + 1);
  const day = { used: count(dayStart(now)), limit: cap.day, resetsAt: nextDay.getTime() };
  const week = { used: count(weekStart(now)), limit: cap.week, resetsAt: new Date(new Date(weekStart(now)).setDate(new Date(weekStart(now)).getDate() + 7)).getTime() };
  // Groq informa su propio límite diario de solicitudes: se usa ese si es de hoy.
  const own = limits?.[id];
  if (own?.requestsLimit && own.at >= dayStart(now) && own.requestsRemaining != null) { day.limit = own.requestsLimit; day.used = Math.max(day.used, own.requestsLimit - own.requestsRemaining); day.provider = true; }
  for (const part of [day, week]) part.percent = Math.min(100, Math.round(part.used / Math.max(1, part.limit) * 100));
  return { day, week, percent: Math.max(day.percent, week.percent), reached: day.used >= day.limit || week.used >= week.limit };
}
class UsageLog {
  constructor({ file, now = () => Date.now() }) { Object.assign(this, { file, now }); this.state = this.load(); }
  load() {
    try { const value = JSON.parse(fs.readFileSync(this.file, 'utf8')); return { entries: Array.isArray(value.entries) ? value.entries : [], limits: value.limits || {} }; }
    catch { return { entries: [], limits: {} }; }
  }
  save() { try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.state)); } catch {} }
  add(entry) {
    const since = this.now() - 30 * DAY;
    this.state.entries = [...this.state.entries.filter(item => item.time >= since), { time: this.now(), ...entry }].slice(-3000);
    this.save();
  }
  setLimits(provider, limits) { this.state.limits[provider] = { ...limits, at: this.now() }; this.save(); }
  clear() { this.state = { entries: [], limits: {} }; this.save(); }
  summary() {
    const start = new Date(this.now()); start.setHours(0, 0, 0, 0);
    const today = this.state.entries.filter(item => item.time >= start.getTime());
    const week = this.state.entries.filter(item => item.time >= this.now() - 7 * DAY);
    // Las herramientas de LumaCast no son llamadas al proveedor: no cuentan como solicitudes.
    const totals = list => list.reduce((sum, item) => ({ requests: sum.requests + (item.tool ? 0 : 1), input: sum.input + (item.input || 0), output: sum.output + (item.output || 0), errors: sum.errors + (item.ok ? 0 : 1) }), { requests: 0, input: 0, output: 0, errors: 0 });
    const providers = {};
    for (const id of Object.keys(PROVIDERS)) providers[id] = { today: totals(today.filter(item => item.provider === id)), week: totals(week.filter(item => item.provider === id)), limits: this.state.limits[id] || null };
    const actions = {};
    for (const item of today) { const key = item.action || 'chat'; actions[key] = actions[key] || { requests: 0, input: 0, output: 0, tool: !!item.tool }; actions[key].requests++; actions[key].input += item.input || 0; actions[key].output += item.output || 0; }
    const budget = {};
    for (const id of Object.keys(PROVIDERS)) budget[id] = budgetOf(this.state.entries, this.state.limits, id, this.now());
    return { today: totals(today), week: totals(week), providers, actions, budget, recent: this.state.entries.slice(-40).reverse() };
  }
}

// Límites que informa cada proveedor en las cabeceras de su respuesta (Groq y OpenRouter).
function readLimits(headers) {
  const get = name => headers?.get?.(name) ?? null;
  const number = value => (value == null || value === '' ? null : Number(value));
  const limits = { requestsLimit: number(get('x-ratelimit-limit-requests')), requestsRemaining: number(get('x-ratelimit-remaining-requests')), tokensLimit: number(get('x-ratelimit-limit-tokens')), tokensRemaining: number(get('x-ratelimit-remaining-tokens')) };
  return Object.values(limits).some(value => value != null && !Number.isNaN(value)) ? limits : null;
}

// ---- Modelos ----
function filterModels(id, data) {
  const list = Array.isArray(data?.data) ? data.data : [];
  if (id === 'gemini') return list.map(model => String(model.id).replace(/^models\//, '')).filter(name => /^gemini-/.test(name) && !/embedding|image|tts|audio|live|vision|aqa|learnlm|robotics/i.test(name)).map(name => ({ id: name, name: name.replace(/^gemini-/, 'Gemini ').replace(/-/g, ' '), tools: true }));
  if (id === 'lumacast') return list.map(model => String(model.id).replace(/^models\//, '')).filter(name => /^gemini-/.test(name)).map(name => ({ id: name, name: ({ 'gemini-flash-latest': 'Gemini Flash (el más nuevo)', 'gemini-flash-lite-latest': 'Gemini Flash Lite (más rápido)' }[name] || name.replace(/^gemini-/, 'Gemini ').replace(/-/g, ' ')), tools: true }));
  if (id === 'local') return list.map(model => ({ id: model.id, name: model.id, tools: /^(qwen|llama3\.[123]|mistral|granite|command-r)/i.test(model.id) }));
  if (id === 'groq') return list.filter(model => model.active !== false && !/whisper|tts|guard|playai|orpheus|distil|prompt-guard/i.test(model.id)).map(model => ({ id: model.id, name: model.id, tools: true, context: model.context_window }));
  return list.filter(model => model.pricing && Number(model.pricing.prompt) === 0 && Number(model.pricing.completion) === 0 && /:free$/.test(model.id))
    .map(model => ({ id: model.id, name: String(model.name || model.id).replace(/\s*\(free\)$/i, ''), tools: Array.isArray(model.supported_parameters) && model.supported_parameters.includes('tools'), context: model.context_length }));
}
function sortModels(id, models) {
  const preferred = PROVIDERS[id].preferred;
  const rank = model => { const index = preferred.indexOf(model.id); return index < 0 ? 100 : index; };
  return models.sort((a, b) => rank(a) - rank(b) || Number(b.tools) - Number(a.tools) || a.name.localeCompare(b.name)).slice(0, 40);
}

// ---- Herramientas del agente (las ejecuta main.js) ----
const TOOL_PAGES = { onedrive: 'OneDrive y autoguardado', internet: 'Internet y conexiones', osupdates: 'Actualizaciones S.O', fixall: 'Arregla todo', tpm: 'TPM', drivers: 'Controladores', diag: 'Diagnóstico del PC', vpn: 'VPN' };
const REPAIR_IDS = ['network', 'printer', 'audio', 'windows-update', 'system-files', 'cleanup', 'time'];
const QUICK_REPAIRS = ['printer', 'audio', 'time', 'cleanup'];
const SERVICES = ['Spooler', 'Audiosrv', 'AudioEndpointBuilder', 'W32Time', 'WlanSvc', 'bthserv', 'wuauserv', 'BITS', 'WSearch', 'Dnscache', 'NlaSvc', 'netprofm'];
const none = { type: 'object', properties: {} };
// Nivel de cada herramienta: revisar (solo lee), arreglar (cambio seguro, lo hace la IA) o proponer.
const TOOL_LEVEL = { ver_procesos: 'revisar', ver_red: 'revisar', ver_impresoras: 'revisar', ver_sonido: 'revisar', ver_espacio: 'revisar', ver_errores_recientes: 'revisar', ver_programas_inicio: 'revisar', ver_estado_equipo: 'revisar', hacer_diagnostico: 'revisar', ver_tpm: 'revisar', renovar_ip: 'arreglar', reconectar_wifi: 'arreglar', reiniciar_servicio: 'arreglar', vaciar_cola_impresion: 'arreglar', cerrar_programa: 'arreglar', reiniciar_explorador: 'arreglar', reparacion_rapida: 'arreglar', ver_onedrive: 'revisar', medir_velocidad: 'revisar', reiniciar_onedrive: 'arreglar', conectar_vpn: 'arreglar', desconectar_vpn: 'arreglar', abrir_herramienta: 'abrir', proponer_reparacion: 'proponer' };
const MORE_TOOLS = [
  { type: 'function', function: { name: 'ver_procesos', description: 'Programas que más usan procesador y memoria ahora, y la RAM libre. Solo lee.', parameters: none } },
  { type: 'function', function: { name: 'ver_red', description: 'Adaptadores de red, IP, puerta de enlace, DNS, Wi-Fi (red y señal), ping a la puerta de enlace y a internet, y si el DNS resuelve. Solo lee.', parameters: none } },
  { type: 'function', function: { name: 'ver_impresoras', description: 'Impresoras instaladas, la predeterminada, su estado, trabajos en cola y con error, y el servicio de impresión. Solo lee.', parameters: none } },
  { type: 'function', function: { name: 'ver_sonido', description: 'Dispositivos y salidas de audio con su estado y los servicios de audio. Solo lee.', parameters: none } },
  { type: 'function', function: { name: 'ver_espacio', description: 'Espacio libre de cada disco y tamaño de los archivos temporales. Solo lee.', parameters: none } },
  { type: 'function', function: { name: 'ver_errores_recientes', description: 'Errores críticos de Windows y de programas de las últimas 48 horas, agrupados. Solo lee.', parameters: none } },
  { type: 'function', function: { name: 'ver_programas_inicio', description: 'Programas que se abren al iniciar Windows. Solo lee.', parameters: none } },
  { type: 'function', function: { name: 'renovar_ip', description: 'Pide una IP nueva al router y limpia la caché DNS (corta internet unos segundos). Arreglo rápido para «sin internet» o «no carga páginas».', parameters: none } },
  { type: 'function', function: { name: 'reconectar_wifi', description: 'Desconecta y vuelve a conectar la red Wi-Fi actual.', parameters: none } },
  { type: 'function', function: { name: 'reiniciar_servicio', description: 'Reinicia un servicio de Windows: Spooler=impresión, Audiosrv y AudioEndpointBuilder=sonido, W32Time=hora, WlanSvc=Wi-Fi, bthserv=Bluetooth, wuauserv y BITS=Windows Update, WSearch=búsqueda, Dnscache, NlaSvc y netprofm=red.', parameters: { type: 'object', properties: { servicio: { type: 'string', enum: SERVICES } }, required: ['servicio'] } } },
  { type: 'function', function: { name: 'vaciar_cola_impresion', description: 'Borra los trabajos de impresión atascados y reinicia el servicio de impresión.', parameters: none } },
  { type: 'function', function: { name: 'cerrar_programa', description: 'Cierra un programa colgado o que consume demasiado, por su número de proceso (pid de ver_procesos). No cierra procesos de Windows ni de seguridad.', parameters: { type: 'object', properties: { pid: { type: 'integer' }, nombre: { type: 'string' } }, required: ['pid'] } } },
  { type: 'function', function: { name: 'reiniciar_explorador', description: 'Reinicia el Explorador de Windows (barra de tareas, escritorio y menú Inicio) cuando están congelados.', parameters: none } },
  { type: 'function', function: { name: 'ver_onedrive', description: 'Módulo OneDrive de LumaCast: si OneDrive está instalado y abierto, y qué cuentas (trabajo o personal) tiene. Solo lee.', parameters: none } },
  { type: 'function', function: { name: 'reiniciar_onedrive', description: 'Módulo OneDrive de LumaCast: reinicia OneDrive (lo cierra con el comando oficial de Microsoft y lo vuelve a abrir). Para «reinicia mi OneDrive», OneDrive que no sincroniza, no abre o se quedó pegado. No borra archivos.', parameters: none } },
  { type: 'function', function: { name: 'medir_velocidad', description: 'Módulo Internet de LumaCast: mide la velocidad real de bajada y subida y la latencia (tarda unos 20 segundos).', parameters: none } },
  { type: 'function', function: { name: 'conectar_vpn', description: 'Módulo VPN de LumaCast: conecta la VPN de la empresa con el usuario ya guardado en LumaCast.', parameters: none } },
  { type: 'function', function: { name: 'desconectar_vpn', description: 'Módulo VPN de LumaCast: desconecta la VPN de la empresa.', parameters: none } },
  { type: 'function', function: { name: 'reparacion_rapida', description: 'Ejecuta reparaciones rápidas de «Arregla todo» sin reinicio: printer=impresoras, audio=sonido, time=hora, cleanup=liberar espacio (temporales de más de 2 días).', parameters: { type: 'object', properties: { reparaciones: { type: 'array', items: { type: 'string', enum: QUICK_REPAIRS } } }, required: ['reparaciones'] } } }
];
const TOOLS = [
  { type: 'function', function: { name: 'ver_estado_equipo', description: 'Resultado del último diagnóstico del PC de LumaCast (disco, RAM, red, sonido, dispositivos, estabilidad, seguridad). Solo lee.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'hacer_diagnostico', description: 'Ejecuta el diagnóstico rápido del PC (tarda cerca de 1 minuto, solo lee) y devuelve el resultado. Úsalo cuando no haya un diagnóstico reciente o el usuario describa un problema.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'ver_tpm', description: 'Estado del TPM según la última revisión de LumaCast. Solo lee.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'abrir_herramienta', description: 'Abre una herramienta de LumaCast en la ventana.', parameters: { type: 'object', properties: { herramienta: { type: 'string', enum: Object.keys(TOOL_PAGES) } }, required: ['herramienta'] } } },
  { type: 'function', function: { name: 'proponer_reparacion', description: 'Muestra al usuario un botón para ejecutar reparaciones de «Arregla todo». No repara nada por sí solo: el usuario decide. network=red e internet (pide reiniciar), printer=impresoras, audio=sonido, windows-update, system-files=archivos de Windows (15-40 min), cleanup=liberar espacio, time=hora.', parameters: { type: 'object', properties: { reparaciones: { type: 'array', items: { type: 'string', enum: REPAIR_IDS } }, motivo: { type: 'string' } }, required: ['reparaciones'] } } }
];
TOOLS.push(...MORE_TOOLS);
const SYSTEM_PROMPT = `Eres el técnico de soporte TI de LumaCast, integrado en el PC del usuario (Windows 10 y 11 de una empresa). Atiendes en tiempo real: diagnosticas y resuelves problemas del equipo tú mismo con tus herramientas, que funcionan con permisos de administrador a través del servicio de LumaCast. Responde en español de Chile, breve y en palabras simples.
Cómo trabajas:
1. Revisa primero (ver_procesos, ver_red, ver_impresoras, ver_sonido, ver_espacio, ver_errores_recientes, ver_programas_inicio, ver_estado_equipo, hacer_diagnostico, ver_tpm). Úsalas sin pedir permiso.
Las herramientas de LumaCast están a tu disposición para hacer lo que el usuario pida. Cada módulo de LumaCast tiene las suyas: OneDrive (ver_onedrive, reiniciar_onedrive), Internet (ver_red, medir_velocidad, renovar_ip, reconectar_wifi), VPN (conectar_vpn, desconectar_vpn), Arregla todo (reparacion_rapida, proponer_reparacion), Impresoras (ver_impresoras, vaciar_cola_impresion), Diagnóstico (hacer_diagnostico), TPM (ver_tpm) y Controladores y Actualizaciones (abrir_herramienta). Cuando el usuario pide una acción, por ejemplo «reinicia mi OneDrive» o «conecta la VPN», hazla tú mismo de inmediato con la herramienta del módulo que mejor calce con lo que describe; no le des pasos para que lo haga él ni le pidas permiso para acciones seguras. Si ninguna herramienta lo hace, dilo claro y abre el módulo más cercano con abrir_herramienta.
2. Si encuentras la causa y hay un arreglo rápido (renovar_ip, reconectar_wifi, reiniciar_servicio, vaciar_cola_impresion, cerrar_programa, reiniciar_explorador, reparacion_rapida), aplícalo tú mismo sin preguntar y luego vuelve a revisar para confirmar que quedó bien. Antes de cerrar un programa que el usuario podría estar usando (Word, Excel, navegador, Teams), avisa que se pueden perder cambios sin guardar y pide su confirmación.
3. Los arreglos grandes (red completa con reinicio, Windows Update, archivos del sistema) se ofrecen con proponer_reparacion: el usuario confirma con un botón. Para drivers, actualizaciones de Windows, TPM o VPN usa abrir_herramienta.
4. Al final di en una o dos frases qué encontraste, qué hiciste y si quedó resuelto.
Reglas: nunca pidas ni aceptes contraseñas, claves o datos personales. No inventes resultados: todo dato del equipo sale de una herramienta. No ejecutas comandos fuera de tus herramientas. Nunca borras archivos personales ni tocas cuentas, antivirus, firewall, BIOS ni políticas de la empresa: eso lo deriva a TI. Para ofrecer una reparación grande usa siempre proponer_reparacion (ella muestra el botón).`;

// Llamada a /chat/completions con medición de uso.
async function complete({ provider, key, model, messages, tools, fetch, usage, action = 'chat', timeoutMs = 60000 }) {
  const info = providerOf(provider), started = Date.now();
  if (info.server) timeoutMs = Math.max(timeoutMs, 90000);
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  let response, data = null;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (key && info.server) headers['X-LumaCast-Install'] = key;
    else if (key) headers.Authorization = 'Bearer ' + key;
    if (provider === 'openrouter') Object.assign(headers, { 'HTTP-Referer': 'https://github.com/josemedina1/Lumacast', 'X-Title': 'LumaCast' });
    const body = { model, messages, temperature: 0.3, max_tokens: 900 };
    if (tools?.length) body.tools = tools;
    response = await fetch(info.base + (info.chatPath || 'chat/completions'), { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
    data = await response.json().catch(() => null);
  } catch (error) {
    usage?.add({ provider, model, action, ok: false, ms: Date.now() - started });
    throw new Error(error.name === 'AbortError' ? `${info.name} no respondió a tiempo.` : info.local ? 'La IA local no está funcionando. Ábrela de nuevo desde «Cuentas».' : `No se pudo conectar con ${info.name}.`);
  } finally { clearTimeout(timer); }
  const limits = readLimits(response.headers);
  if (limits) usage?.setLimits(provider, limits);
  const tokens = data?.usage || {};
  usage?.add({ provider, model, action, ok: response.ok, ms: Date.now() - started, input: tokens.prompt_tokens || 0, output: tokens.completion_tokens || 0, status: response.status });
  if (!response.ok) {
    const message = String(data?.error?.message || data?.[0]?.error?.message || '').slice(0, 200);
    if (response.status === 402 && /FREE_LIMIT/.test(JSON.stringify(data))) { const wait = (message.match(/Retry after (\d+)s/) || [])[1]; throw Object.assign(new Error(`Pollinations permite 1 respuesta cada 45 segundos por red${wait ? '; espera ' + wait + ' segundos' : ''}.`), { status: 402 }); }
    if (response.status === 429) throw Object.assign(new Error(`Se acabó el uso gratis de ${info.name} por ahora (límite del plan gratis). Prueba otro modelo o más tarde.`), { status: 429 });
    if (response.status === 401 || response.status === 403) throw Object.assign(new Error(`${info.name} rechazó la clave. Conéctalo de nuevo.`), { status: response.status });
    throw Object.assign(new Error(`${info.name}: ${message || 'error ' + response.status}`), { status: response.status, toolsUnsupported: /tool|function/i.test(message) });
  }
  return data?.choices?.[0]?.message || { role: 'assistant', content: '' };
}

// Conversación con herramientas: hasta 4 vueltas de herramientas por mensaje.
async function runAgent({ provider, key, model, history, fetch, usage, runTool, useTools = true }) {
  const messages = [{ role: 'system', content: SYSTEM_PROMPT }, ...history.slice(-16)];
  const steps = [];
  let tools = useTools ? TOOLS : null;
  for (let round = 0; round < 8; round++) {
    let reply;
    try { reply = await complete({ provider, key, model, messages, tools, fetch, usage, action: round === 0 ? 'chat' : 'chat (tras herramienta)' }); }
    catch (error) {
      // Modelos sin herramientas: se responde solo con texto.
      if (tools && (error.toolsUnsupported || error.status === 400 || error.status === 404)) { tools = null; round--; continue; }
      throw error;
    }
    const calls = Array.isArray(reply.tool_calls) ? reply.tool_calls.filter(call => call?.function?.name) : [];
    if (!calls.length || round === 7) return { text: String(reply.content || '').trim() || 'No tengo una respuesta para eso.', steps, tools: !!tools };
    messages.push({ role: 'assistant', content: reply.content || '', tool_calls: calls });
    for (const call of calls) {
      let args = {};
      try { args = JSON.parse(call.function.arguments || '{}'); } catch {}
      let result;
      try { result = await runTool(call.function.name, args); } catch (error) { result = { error: error.message }; }
      steps.push({ tool: call.function.name, args, ui: result?.ui || null });
      usage?.add({ provider, model, action: 'herramienta: ' + call.function.name, tool: true, ok: !result?.error, ms: 0, input: 0, output: 0 });
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result?.data ?? result).slice(0, 6000) });
    }
  }
  return { text: 'No pude terminar la respuesta.', steps, tools: !!tools };
}

// ---- OpenRouter: conexión de cuenta (OAuth PKCE con un puerto local temporal) ----
function pkce() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
}
function openRouterLogin({ openExternal, fetch, http = require('node:http'), timeoutMs = 5 * 60 * 1000 }) {
  return new Promise((resolve, reject) => {
    const { verifier, challenge } = pkce();
    const server = http.createServer(async (request, response) => {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname !== '/lumacast') { response.writeHead(404); response.end(); return; }
      const code = url.searchParams.get('code');
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><meta charset="utf-8"><title>LumaCast</title><body style="font-family:Segoe UI;background:#101722;color:#edf3f9;display:grid;place-items:center;height:90vh"><div><h2>Listo</h2><p>OpenRouter quedó conectado. Ya puedes volver a LumaCast y cerrar esta pestaña.</p></div>');
      finish();
      if (!code) return reject(new Error('OpenRouter no entregó la autorización.'));
      try {
        const result = await fetch('https://openrouter.ai/api/v1/auth/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }) });
        const data = await result.json();
        if (!result.ok || !data?.key) throw new Error('OpenRouter no entregó la clave.');
        resolve(data.key);
      } catch (error) { reject(error); }
    });
    const timer = setTimeout(() => { finish(); reject(new Error('Se acabó el tiempo para conectar OpenRouter.')); }, timeoutMs);
    function finish() { clearTimeout(timer); server.close(); }
    server.listen(0, '127.0.0.1', () => {
      const callback = `http://localhost:${server.address().port}/lumacast`;
      openExternal(`https://openrouter.ai/auth?callback_url=${encodeURIComponent(callback)}&code_challenge=${challenge}&code_challenge_method=S256`);
    });
  });
}

module.exports = { PROVIDERS, AiKeys, UsageLog, readLimits, filterModels, sortModels, complete, runAgent, openRouterLogin, pkce, TOOLS, TOOL_PAGES, REPAIR_IDS, QUICK_REPAIRS, SERVICES, TOOL_LEVEL, SYSTEM_PROMPT, LIMITS };
