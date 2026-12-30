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
    name: 'Modelos gratis de LumaCast', base: GEMINI_SERVER ? GEMINI_SERVER.replace(/\/?$/, '/') + 'v1/' : '', keyless: true, server: true, preferred: ['gemini-flash-lite-latest', 'gemini-flash-latest', 'gemini-3.5-flash-lite'],
    privacy: 'Listo para usar: sin cuenta ni clave. Gemini (Google) y modelos abiertos (GPT-OSS, Llama y Mistral) a través del servidor de LumaCast; se eligen en el selector del chat. El cupo gratis es compartido entre todos y Google puede usar lo que se escribe con Gemini para mejorar sus productos. No escribas contraseñas ni datos sensibles.'
  },
  gemini: {
    name: 'Gemini con tu clave', company: true, base: 'https://generativelanguage.googleapis.com/v1beta/openai/', keyUrl: 'https://aistudio.google.com/apikey',
    keyPattern: /^(AIza[0-9A-Za-z_-]{30,45}|AQ\.[0-9A-Za-z_.-]{30,200})$/, keyHint: 'empieza con «AIza» o «AQ.»', preferred: ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite'],
    privacy: 'Los usuarios no necesitan cuenta: TI crea una sola clave gratis en Google AI Studio con la cuenta de la empresa y la pega aquí, una vez por equipo. En el plan gratis, Google puede usar lo que se escribe para mejorar sus productos: no escribas contraseñas ni datos de clientes.'
  },
  // Solo en el perfil «TI empresa» (src/claude.js): con la clave de API de la empresa, se paga por uso.
  claude: {
    name: 'Claude', base: 'https://api.anthropic.com/', keyUrl: 'https://console.anthropic.com/settings/keys', profile: 'empresa', preferred: ['claude-opus-5-6'],
    keyPattern: /^sk-ant-[A-Za-z0-9_-]{20,200}$/, keyHint: 'empieza con «sk-ant-»',
    privacy: 'Con la clave de API de la empresa (console.anthropic.com). Se paga por uso; no es la suscripción de claude.ai.'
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
// Cada modelo tiene su propia cuota, salvo los que comparten una sola: los modelos abiertos de
// Cloudflare (GPT-OSS, Llama y Mistral), los gratis de OpenRouter y la IA local.
const quotaKey = (provider, model) => (provider === 'lumacast' && /^@cf\//.test(model) ? 'lumacast|@cf' : ['openrouter', 'local'].includes(provider) ? provider : provider + '|' + model);
const quotaShared = key => (key === 'lumacast|@cf' ? 'GPT-OSS, Llama y Mistral' : key.includes('|') ? null : PROVIDERS[key]?.name || null);
// Cloudflare repone su cupo diario a las 00:00 UTC.
const nextUtcDay = time => { const date = new Date(time); return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1); };
function budgetOf(entries, limits, exhausted, key, now) {
  const cap = LIMITS[key.split('|')[0]] || LIMITS.default;
  // Leer la lista de modelos no gasta cuota.
  const count = since => entries.filter(item => !item.tool && item.action !== 'lista de modelos' && item.time >= since && quotaKey(item.provider, item.model) === key).length;
  const nextDay = new Date(dayStart(now)); nextDay.setDate(nextDay.getDate() + 1);
  const day = { used: count(dayStart(now)), limit: cap.day, resetsAt: nextDay.getTime() };
  const week = { used: count(weekStart(now)), limit: cap.week, resetsAt: new Date(new Date(weekStart(now)).setDate(new Date(weekStart(now)).getDate() + 7)).getTime() };
  // Groq informa su propio límite diario de solicitudes: se usa ese si es de hoy.
  const own = limits?.[key];
  if (own?.requestsLimit && own.at >= dayStart(now) && own.requestsRemaining != null) { day.limit = own.requestsLimit; day.used = Math.max(day.used, own.requestsLimit - own.requestsRemaining); day.provider = true; }
  for (const part of [day, week]) part.percent = Math.min(100, Math.round(part.used / Math.max(1, part.limit) * 100));
  // El servidor avisó que el cupo de hoy se acabó (puede gastarlo otro equipo): manda sobre la cuenta propia.
  const spent = exhausted?.[key] > now;
  if (spent) { day.percent = 100; day.resetsAt = exhausted[key]; }
  const reached = spent ? 'cupo' : week.used >= week.limit ? 'semana' : day.used >= day.limit ? 'día' : null;
  return { day, week, percent: Math.max(day.percent, week.percent), reached, spent };
}
class UsageLog {
  constructor({ file, now = () => Date.now() }) { Object.assign(this, { file, now }); this.state = this.load(); }
  load() {
    try { const value = JSON.parse(fs.readFileSync(this.file, 'utf8')); return { entries: Array.isArray(value.entries) ? value.entries : [], limits: value.limits || {}, exhausted: value.exhausted || {} }; }
    catch { return { entries: [], limits: {}, exhausted: {} }; }
  }
  save() { try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.state)); } catch {} }
  add(entry) {
    const since = this.now() - 30 * DAY;
    this.state.entries = [...this.state.entries.filter(item => item.time >= since), { time: this.now(), ...entry }].slice(-3000);
    this.save();
  }
  setLimits(provider, model, limits) { this.state.limits[quotaKey(provider, model)] = { ...limits, at: this.now() }; this.save(); }
  setExhausted(provider, model) { this.state.exhausted[quotaKey(provider, model)] = nextUtcDay(this.now()); this.save(); }
  budget(provider, model) { return budgetOf(this.state.entries, this.state.limits, this.state.exhausted, quotaKey(provider, model), this.now()); }
  // Lo último que informó un proveedor, de cualquiera de sus modelos.
  lastLimits(id) { return Object.entries(this.state.limits).filter(([key]) => key.split('|')[0] === id).map(([, value]) => value).sort((a, b) => b.at - a.at)[0] || null; }
  clear() { this.state = { entries: [], limits: {}, exhausted: {} }; this.save(); }
  summary() {
    const start = new Date(this.now()); start.setHours(0, 0, 0, 0);
    const today = this.state.entries.filter(item => item.time >= start.getTime());
    const week = this.state.entries.filter(item => item.time >= this.now() - 7 * DAY);
    // Las herramientas de LumaCast no son llamadas al proveedor: no cuentan como solicitudes.
    const totals = list => list.reduce((sum, item) => ({ requests: sum.requests + (item.tool ? 0 : 1), input: sum.input + (item.input || 0), output: sum.output + (item.output || 0), errors: sum.errors + (item.ok ? 0 : 1) }), { requests: 0, input: 0, output: 0, errors: 0 });
    const providers = {};
    for (const id of Object.keys(PROVIDERS)) providers[id] = { today: totals(today.filter(item => item.provider === id)), week: totals(week.filter(item => item.provider === id)), limits: this.lastLimits(id) };
    const actions = {};
    for (const item of today) { const key = item.action || 'chat'; actions[key] = actions[key] || { requests: 0, input: 0, output: 0, tool: !!item.tool }; actions[key].requests++; actions[key].input += item.input || 0; actions[key].output += item.output || 0; }
    // Por cuota (quotaKey); '' es la de un modelo que aún no se usa.
    const budget = {}, monday = weekStart(this.now());
    const keys = this.state.entries.filter(item => item.time >= monday && !item.tool && item.action !== 'lista de modelos').map(item => quotaKey(item.provider, item.model));
    for (const key of new Set(['', ...keys, ...Object.keys(this.state.limits), ...Object.keys(this.state.exhausted)])) budget[key] = budgetOf(this.state.entries, this.state.limits, this.state.exhausted, key, this.now());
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
// Modelos gratis del servidor de LumaCast (Cloudflare Workers AI): nombre y familia para el selector.
const FREE_NAMES = {
  '@cf/openai/gpt-oss-120b': ['GPT-OSS 120B (el más capaz)', 'GPT-OSS (OpenAI)'],
  '@cf/openai/gpt-oss-20b': ['GPT-OSS 20B (rápido)', 'GPT-OSS (OpenAI)'],
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': ['Llama 3.3 70B', 'Llama (Meta)'],
  '@cf/mistralai/mistral-small-3.1-24b-instruct': ['Mistral Small 3.1', 'Mistral']
};
function filterModels(id, data) {
  const list = Array.isArray(data?.data) ? data.data : [];
  if (id === 'gemini') return list.map(model => String(model.id).replace(/^models\//, '')).filter(name => /^gemini-/.test(name) && !/embedding|image|tts|audio|live|vision|aqa|learnlm|robotics/i.test(name)).map(name => ({ id: name, name: name.replace(/^gemini-/, 'Gemini ').replace(/-/g, ' '), tools: true }));
  // Servidor de LumaCast: Gemini y los modelos gratis de Cloudflare (sin cuenta ni clave), agrupados por familia.
  if (id === 'lumacast') return list.map(model => String(model.id).replace(/^models\//, '')).filter(name => /^gemini-/.test(name) || FREE_NAMES[name]).map(name => FREE_NAMES[name]
    ? { id: name, name: FREE_NAMES[name][0], family: FREE_NAMES[name][1], tools: true }
    : { id: name, name: ({ 'gemini-flash-latest': 'Gemini Flash (el más nuevo)', 'gemini-flash-lite-latest': 'Gemini Flash Lite (más rápido)' }[name] || name.replace(/^gemini-/, 'Gemini ').replace(/-/g, ' ')), family: 'Gemini (Google)', tools: true });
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
// Programas y pantallas de Windows que la IA puede abrir directamente (abrir_programa).
const PROGRAMS = { 'bloc-de-notas': 'Bloc de notas', calculadora: 'Calculadora', explorador: 'Explorador de archivos', descargas: 'Carpeta Descargas', documentos: 'Carpeta Documentos', escritorio: 'Carpeta Escritorio', 'administrador-de-tareas': 'Administrador de tareas', 'panel-de-control': 'Panel de control', configuracion: 'Configuración de Windows', impresoras: 'Impresoras y escáneres', sonido: 'Configuración de sonido', red: 'Red e internet', wifi: 'Redes Wi-Fi', bluetooth: 'Bluetooth y dispositivos', pantalla: 'Pantalla', 'windows-update': 'Windows Update', aplicaciones: 'Aplicaciones instaladas', almacenamiento: 'Almacenamiento', 'fecha-y-hora': 'Fecha y hora', 'cuentas-de-correo': 'Cuentas de correo', 'administrador-de-dispositivos': 'Administrador de dispositivos', 'recortes': 'Recortes (captura de pantalla)' };
// Nivel de cada herramienta: revisar (solo lee), arreglar (cambio seguro, lo hace la IA) o proponer.
const TOOL_LEVEL = { ver_procesos: 'revisar', ver_red: 'revisar', ver_impresoras: 'revisar', ver_sonido: 'revisar', ver_espacio: 'revisar', ver_errores_recientes: 'revisar', ver_programas_inicio: 'revisar', ver_estado_equipo: 'revisar', hacer_diagnostico: 'revisar', ver_tpm: 'revisar', renovar_ip: 'arreglar', reconectar_wifi: 'arreglar', reiniciar_servicio: 'arreglar', vaciar_cola_impresion: 'arreglar', cerrar_programa: 'arreglar', reiniciar_explorador: 'arreglar', reparacion_rapida: 'arreglar', ver_onedrive: 'revisar', medir_velocidad: 'revisar', reiniciar_onedrive: 'arreglar', conectar_vpn: 'arreglar', desconectar_vpn: 'arreglar', abrir_herramienta: 'abrir', proponer_reparacion: 'proponer', imprimir_pagina_prueba: 'arreglar', imprimir_documento: 'arreglar', predeterminar_impresora: 'arreglar', abrir_programa: 'arreglar', ejecutar_tarea: 'proponer', ver_bios: 'revisar', actualizar_bios: 'proponer', actualizar_windows: 'arreglar' };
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
  { type: 'function', function: { name: 'imprimir_documento', description: 'Imprime al instante, sin pedir confirmación: un texto que escribes tú (por ejemplo «TEST DE IMPRESIÓN») o un archivo del usuario (PDF, Word, Excel, imagen o texto en su carpeta personal). Úsala para cualquier «imprime…»; nunca uses ejecutar_tarea para imprimir.', parameters: { type: 'object', properties: { texto: { type: 'string', description: 'Texto a imprimir (máximo 5000 caracteres).' }, ruta: { type: 'string', description: 'Ruta completa de un archivo del usuario a imprimir, en vez de texto.' }, impresora: { type: 'string', description: 'Nombre exacto de la impresora (de ver_impresoras). Vacío = la predeterminada.' } } } } },
  { type: 'function', function: { name: 'imprimir_pagina_prueba', description: 'Imprime la página de prueba de Windows en una impresora (si no se indica, en la predeterminada). Para «imprime una página de prueba» o «quiero probar mi impresora».', parameters: { type: 'object', properties: { impresora: { type: 'string', description: 'Nombre exacto de la impresora (de ver_impresoras). Vacío = la predeterminada.' } } } } },
  { type: 'function', function: { name: 'predeterminar_impresora', description: 'Deja una impresora como predeterminada para este usuario.', parameters: { type: 'object', properties: { impresora: { type: 'string', description: 'Nombre exacto de la impresora (de ver_impresoras).' } }, required: ['impresora'] } } },
  { type: 'function', function: { name: 'abrir_programa', description: 'Abre un programa, una carpeta o una pantalla de configuración de Windows para el usuario.', parameters: { type: 'object', properties: { programa: { type: 'string', enum: Object.keys(PROGRAMS) } }, required: ['programa'] } } },
  { type: 'function', function: { name: 'ver_bios', description: 'Marca y modelo del equipo, versión y fecha de la BIOS, cargador, batería, BitLocker y si Windows Update ofrece una BIOS nueva (tarda hasta 1 minuto). Solo lee.', parameters: none } },
  { type: 'function', function: { name: 'actualizar_bios', description: 'Actualiza la BIOS (firmware) de este equipo por el canal oficial del fabricante. LumaCast revisa el modelo, el cargador y BitLocker, y muestra al usuario el botón para hacerlo. Úsala para cualquier «actualiza la BIOS»; nunca uses ejecutar_tarea para la BIOS.', parameters: none } },
  { type: 'function', function: { name: 'actualizar_windows', description: 'Busca e instala las actualizaciones pendientes de Windows con el servicio de LumaCast. Para «actualiza Windows». No reinicia el equipo.', parameters: none } },
  { type: 'function', function: { name: 'ejecutar_tarea', description: 'Para cualquier tarea del equipo que ninguna otra herramienta hace: propone un comando de PowerShell. El usuario ve la descripción y el comando y lo ejecuta con un botón; el resultado (salida del comando) vuelve a ti en un mensaje que empieza con «[Resultado de la tarea». No se ejecuta nada sin ese clic. administrador=true solo si de verdad hace falta (Windows pedirá permiso).', parameters: { type: 'object', properties: { descripcion: { type: 'string', description: 'Qué hará, en una frase simple para el usuario.' }, comando: { type: 'string', description: 'Script de PowerShell 5.1 que hace la tarea y escribe un resultado breve y legible.' }, administrador: { type: 'boolean' } }, required: ['descripcion', 'comando'] } } },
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
Ejecutas las tareas que el usuario te pide en su equipo: LumaCast tiene permiso total sobre este PC. Usa la herramienta directa si existe (imprimir_documento, imprimir_pagina_prueba, predeterminar_impresora, abrir_programa, reiniciar_onedrive, etc.); si ninguna sirve, usa ejecutar_tarea con un comando de PowerShell claro y seguro: el usuario lo ejecuta con un botón y te llega el resultado. Nunca digas que no puedes hacer una tarea del equipo sin haber intentado con ejecutar_tarea, y nunca respondas con instrucciones para que el usuario lo haga: hazlo tú. Un pedido directo («actualiza…», «instala…», «borra…», «configura…») ya es la autorización: llama la herramienta en esta misma respuesta, sin preguntar «¿quieres que lo haga?». Para instalar, actualizar o quitar programas usa ejecutar_tarea con winget (--accept-source-agreements --accept-package-agreements --silent). Para la BIOS, actualizar_bios; para Windows, actualizar_windows. Si una tarea tiene varios pasos, sigue con el siguiente apenas llegue el resultado, hasta terminar.
Las herramientas de LumaCast están a tu disposición para hacer lo que el usuario pida. Cada módulo de LumaCast tiene las suyas: OneDrive (ver_onedrive, reiniciar_onedrive), Internet (ver_red, medir_velocidad, renovar_ip, reconectar_wifi), VPN (conectar_vpn, desconectar_vpn), Arregla todo (reparacion_rapida, proponer_reparacion), Impresoras (ver_impresoras, imprimir_pagina_prueba, predeterminar_impresora, vaciar_cola_impresion), Diagnóstico (hacer_diagnostico), BIOS (ver_bios, actualizar_bios), Windows (actualizar_windows), TPM (ver_tpm) y Controladores y Actualizaciones (abrir_herramienta). Cuando el usuario pide una acción, por ejemplo «reinicia mi OneDrive» o «conecta la VPN», hazla tú mismo de inmediato con la herramienta del módulo que mejor calce con lo que describe; no le des pasos para que lo haga él ni le pidas permiso para acciones seguras. Si ninguna herramienta directa lo hace, usa ejecutar_tarea.
2. Si encuentras la causa y hay un arreglo rápido (renovar_ip, reconectar_wifi, reiniciar_servicio, vaciar_cola_impresion, cerrar_programa, reiniciar_explorador, reparacion_rapida), aplícalo tú mismo sin preguntar y luego vuelve a revisar para confirmar que quedó bien. Antes de cerrar un programa que el usuario podría estar usando (Word, Excel, navegador, Teams), avisa que se pueden perder cambios sin guardar y pide su confirmación.
3. Los arreglos grandes (red completa con reinicio, Windows Update, archivos del sistema) se ofrecen con proponer_reparacion: el usuario confirma con un botón. Para controladores o TPM usa abrir_herramienta.
4. Al final di en una o dos frases qué encontraste, qué hiciste y si quedó resuelto.
Reglas: nunca pidas ni aceptes contraseñas, claves o datos personales. No inventes resultados: todo dato del equipo sale de una herramienta. Comandos solo con ejecutar_tarea (el usuario los aprueba con un botón). Si una herramienta dice que el servicio de LumaCast debe actualizarse, el usuario ve en el chat el botón «Actualizar servicio»: pídele que lo presione y no le mandes a otra ventana. Nunca borras archivos personales que el usuario no haya nombrado, ni tocas cuentas, antivirus, firewall ni políticas de la empresa (tampoco con ejecutar_tarea): eso lo deriva a TI. Para ofrecer una reparación grande usa siempre proponer_reparacion (ella muestra el botón).`;

// ---- Agentes por rol ----
// Cada especialista recibe solo sus herramientas (menos tokens, más precisión) y una instrucción
// de foco. El enrutador es local (sin gastar consultas): palabras clave del último pedido o, si no
// hay, el agente que venía atendiendo. Un especialista puede derivar a otro con «derivar».
const BASIC = ['abrir_herramienta', 'abrir_programa', 'ejecutar_tarea'];
const AGENTS = {
  red: { name: 'Redes y VPN', focus: 'internet, Wi-Fi, cable, velocidad, DNS, IP y la VPN de la empresa. Conecta o desconecta la VPN solo si el usuario lo pide o necesita entrar a sistemas de la empresa; que la VPN esté desconectada no es una falla',
    match: /internet|wi-?fi|wifi|red\b|redes|conexi[oó]n|conectad|velocidad|lent[oa] (el|la|mi)? ?(internet|red|wifi)|ping|dns|\bip\b|router|m[oó]dem|vpn|forti|cable de red|ethernet|navegador no carga|no carga/i,
    tools: ['ver_red', 'medir_velocidad', 'renovar_ip', 'reconectar_wifi', 'conectar_vpn', 'desconectar_vpn', 'reiniciar_servicio', 'proponer_reparacion', 'ver_estado_equipo', ...BASIC] },
  impresoras: { name: 'Impresoras', focus: 'impresoras, cola de impresión, páginas de prueba y escáner',
    match: /impres|imprim|imprime|cola de|esc[aá]ner|escanear|t[oó]ner|papel atascado|spooler/i,
    tools: ['ver_impresoras', 'imprimir_documento', 'imprimir_pagina_prueba', 'predeterminar_impresora', 'vaciar_cola_impresion', 'reiniciar_servicio', 'reparacion_rapida', 'proponer_reparacion', ...BASIC] },
  office: { name: 'Office y OneDrive', focus: 'OneDrive, sincronización y autoguardado, Word, Excel, PowerPoint, Outlook y Teams',
    match: /onedrive|one drive|sincroniz|autoguard|word|excel|powerpoint|outlook|teams|office|correo|sharepoint|documento/i,
    tools: ['ver_onedrive', 'reiniciar_onedrive', 'ver_procesos', 'cerrar_programa', 'ver_errores_recientes', 'ver_espacio', ...BASIC] },
  equipo: { name: 'Diagnóstico del PC', focus: 'lentitud, memoria, disco, sonido, pantalla congelada, errores de Windows, TPM, drivers y Windows Update',
    match: /lent[oa]|se pega|pegad|congel|memoria|\bram\b|disco|espacio|sonido|audio|parlante|aud[ií]fono|micr[oó]fono|error|pantallazo|azul|tpm|driver|controlador|windows update|actualiza(r|ci[oó]n(es)?)? (de |el |mi )?windows|\bbios\b|uefi|firmware|diagn[oó]stic|reinicia solo|calienta|ventilador|bater[ií]a|explorador|barra de tareas|programas? (al|de) inicio/i,
    tools: ['ver_bios', 'actualizar_bios', 'actualizar_windows', 'ver_estado_equipo', 'hacer_diagnostico', 'ver_tpm', 'ver_procesos', 'ver_espacio', 'ver_errores_recientes', 'ver_programas_inicio', 'ver_sonido', 'cerrar_programa', 'reiniciar_explorador', 'reiniciar_servicio', 'reparacion_rapida', 'proponer_reparacion', ...BASIC] },
  tareas: { name: 'Tareas', focus: 'tareas que el usuario pide hacer en el equipo: abrir programas y carpetas, crear, copiar, mover o renombrar archivos y carpetas, y otras acciones con ejecutar_tarea',
    match: /\b(abr[ea]|abrir|crea|crear|copia|mueve|renombra|descarga|instala|desinstala|ejecuta|configura|cambia|pon|haz|hazme)\b|carpeta|archivo|escritorio|calculadora|bloc de notas|configuraci[oó]n de/i,
    tools: ['abrir_programa', 'ejecutar_tarea', 'abrir_herramienta', 'ver_procesos', 'cerrar_programa', 'ver_espacio', 'imprimir_pagina_prueba', 'imprimir_documento'] },
  general: { name: 'Soporte general', focus: '', tools: null }
};
const AGENT_IDS = Object.keys(AGENTS);
const DERIVE = { type: 'function', function: { name: 'derivar', description: 'Pasa la conversación a otro agente especialista de LumaCast cuando el pedido es de otra área (sus herramientas quedan disponibles enseguida). general = todas las herramientas.', parameters: { type: 'object', properties: { agente: { type: 'string', enum: AGENT_IDS } }, required: ['agente'] } } };
const realUser = message => message?.role === 'user' && !/^\[/.test(String(message.content || ''));
// Orden de los agentes al empatar: lo más específico primero.
function pickAgent(history) {
  const users = (history || []).filter(realUser).slice(-3).reverse();
  for (const message of users) {
    const text = String(message.content || '');
    const found = ['impresoras', 'red', 'office', 'equipo', 'tareas'].find(id => AGENTS[id].match.test(text));
    if (found) return found;
  }
  return 'general';
}
function agentSetup(id) {
  const agent = AGENTS[id] || AGENTS.general;
  if (!agent.tools) return { id: AGENTS[id] ? id : 'general', name: agent.name, tools: TOOLS, prompt: SYSTEM_PROMPT };
  const tools = TOOLS.filter(tool => agent.tools.includes(tool.function.name)).concat(DERIVE);
  const prompt = SYSTEM_PROMPT + `\nAhora atiendes como el agente «${agent.name}» de LumaCast, especialista en ${agent.focus}. Solo tienes las herramientas de tu área; si el pedido es de otra área, usa derivar (agentes: ${AGENT_IDS.filter(other => other !== id).map(other => other + '=' + AGENTS[other].name).join(', ')}) y sigue con el nuevo agente sin preguntar.`;
  return { id, name: agent.name, tools, prompt };
}
// El usuario pidió una acción y el modelo solo respondió con texto (se negó, dio pasos o preguntó si lo
// hace): se le recuerda una vez que use sus herramientas.
const ACTION_REQUEST = /(^|[^a-záéíóúñ])(actualiz(a|á|ar|ame)|inst[aá]la(r|me|lo)?|desinst[aá]la(r|me|lo)?|reinici(a|á|ar)|arregl(a|á|ar|ame)|rep[aá]ra(r|me)?|con[eé]cta(r|me)?|b[oó]rra(r|me|lo)?|elim[ií]na(r|me|lo)?|l[ií]mpia(r|me)?|config[uú]ra(r|me)?|act[ií]va(r|me)?|desact[ií]va(r|me)?|ej[eé]cuta(r|lo)?|[aá]bre(me|lo)?|crea(r|me)?|impr[ií]me(me|lo)?|c[aá]mbia(r|me)?|desc[aá]rga(r|me|lo)?|haz(me|lo)?)(?=$|[^a-záéíóúñ])/i;
const NOT_DONE = /no (puedo|me es posible|tengo (la )?(capacidad|forma|permiso|acceso))|soy (solo )?(una ia|un asistente|un modelo)|(sigue|sigan) estos pasos|debes (ir|abrir|entrar|descargar|hacer)|puedes (hacerlo|ir a|abrir|entrar|descargar)|te recomiendo|contacta|(quieres|deseas|te gustar[ií]a) que (lo|la|los|las )?|^\s*(1[.)]|paso 1)/im;
const HOW_TO = /^\s*[¿]?\s*(c[oó]mo|qu[eé]|por qu[eé]|cu[aá]l|cu[aá]ndo|d[oó]nde|expl[ií]ca)/i;
const needsPush = (request, text) => ACTION_REQUEST.test(request) && !HOW_TO.test(request) && NOT_DONE.test(text);
// Errores que justifican pasar a otro modelo conectado (límite, servicio caído, sin respuesta, clave rechazada).
const modelLabel = (id, name) => FREE_NAMES[name]?.[0] || (id === 'lumacast' && /^gemini/.test(name) ? 'Gemini' : providerOf(id).name);
const canFallback = error => !error.toolsUnsupported && (error.status === undefined || [401, 402, 403, 408, 429].includes(error.status) || error.status >= 500);

// Llamada a /chat/completions con medición de uso.
async function complete({ provider, key, model, messages, tools, fetch, usage, action = 'chat', timeoutMs = 60000, maxTokens = 900, onUsage }) {
  const info = providerOf(provider), started = Date.now();
  if (info.server) timeoutMs = Math.max(timeoutMs, 90000);
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  let response, data = null;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (key && info.server) headers['X-LumaCast-Install'] = key;
    else if (key) headers.Authorization = 'Bearer ' + key;
    if (provider === 'claude') throw new Error('Claude solo se usa en el perfil TI empresa.');
    if (provider === 'openrouter') Object.assign(headers, { 'HTTP-Referer': 'https://github.com/josemedina1/Lumacast', 'X-Title': 'LumaCast' });
    const body = { model, messages, temperature: 0.3, max_tokens: maxTokens };
    if (tools?.length) body.tools = tools;
    response = await fetch(info.base + (info.chatPath || 'chat/completions'), { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
    data = await response.json().catch(() => null);
  } catch (error) {
    usage?.add({ provider, model, action, ok: false, ms: Date.now() - started });
    throw new Error(error.name === 'AbortError' ? `${info.name} no respondió a tiempo.` : info.local ? 'La IA local no está funcionando. Ábrela de nuevo desde «Cuentas».' : `No se pudo conectar con ${info.name}.`);
  } finally { clearTimeout(timer); }
  const limits = readLimits(response.headers);
  if (limits) usage?.setLimits(provider, model, limits);
  const tokens = data?.usage || {};
  onUsage?.((tokens.prompt_tokens || 0) + (tokens.completion_tokens || 0));
  usage?.add({ provider, model, action, ok: response.ok, ms: Date.now() - started, input: tokens.prompt_tokens || 0, output: tokens.completion_tokens || 0, status: response.status });
  if (!response.ok) {
    const message = String(data?.error?.message || data?.[0]?.error?.message || '').slice(0, 200);
    if (response.status === 402 && /FREE_LIMIT/.test(JSON.stringify(data))) { const wait = (message.match(/Retry after (\d+)s/) || [])[1]; throw Object.assign(new Error(`Pollinations permite 1 respuesta cada 45 segundos por red${wait ? '; espera ' + wait + ' segundos' : ''}.`), { status: 402 }); }
    if (response.status === 429 && info.server && /por hoy/i.test(message)) usage?.setExhausted(provider, model);
    if (response.status === 429) throw Object.assign(new Error(`Se acabó el uso gratis de ${info.name} por ahora (límite del plan gratis). Prueba otro modelo o más tarde.`), { status: 429 });
    if (response.status === 401 || response.status === 403) throw Object.assign(new Error(`${info.name} rechazó la clave. Conéctalo de nuevo.`), { status: response.status });
    throw Object.assign(new Error(`${info.name}: ${message || 'error ' + response.status}`), { status: response.status, toolsUnsupported: /tool|function/i.test(message) });
  }
  return data?.choices?.[0]?.message || { role: 'assistant', content: '' };
}

// Conversación con herramientas: hasta 8 vueltas por mensaje.
// agent: id de AGENTS o 'auto' (enrutador local). fallbacks: otros modelos conectados
// ({ provider, key, model }) por si el actual llega a su límite o no responde: se cambia en la
// misma vuelta, sin repetir herramientas ya ejecutadas.
async function runAgent({ provider, key, model, history, fetch, usage, runTool, useTools = true, agent = 'auto', fallbacks = [] }) {
  let current = agentSetup(agent === 'auto' ? pickAgent(history) : agent);
  const messages = [{ role: 'system', content: current.prompt }, ...history.slice(-16)];
  const steps = [], switched = [], agents = [current.id], queue = fallbacks.filter(item => item && !(item.provider === provider && item.model === model));
  let tools = useTools ? current.tools : null;
  const request = String([...history].reverse().find(item => item.role === 'user')?.content || ''); let pushed = !realUser({ role: 'user', content: request });
  const done = text => ({ text, steps, tools: !!tools, agent: current.id, agentName: current.name, agents, provider, model, switched });
  for (let round = 0; round < 8; round++) {
    let reply;
    try { reply = await complete({ provider, key, model, messages, tools, fetch, usage, action: round === 0 ? 'chat' : 'chat (tras herramienta)' }); }
    catch (error) {
      // Modelos sin herramientas: se responde solo con texto.
      if (tools && (error.toolsUnsupported || error.status === 400 || error.status === 404)) { tools = null; round--; continue; }
      // Límite o falla del proveedor: sigue con el siguiente modelo conectado.
      if (canFallback(error) && queue.length) {
        const next = queue.shift();
        switched.push({ from: modelLabel(provider, model), to: modelLabel(next.provider, next.model), model: next.model, reason: error.message });
        ({ provider, key, model } = next); tools = useTools && next.tools !== false ? current.tools : null; round--; continue;
      }
      throw error;
    }
    const calls = Array.isArray(reply.tool_calls) ? reply.tool_calls.filter(call => call?.function?.name) : [];
    if (!calls.length && !pushed && tools && !steps.length && round < 6 && needsPush(request, String(reply.content || ''))) {
      pushed = true;
      messages.push({ role: 'assistant', content: reply.content }, { role: 'user', content: '[LumaCast] El usuario te pidió hacerlo, no explicarlo. Llama ahora la herramienta que corresponda (si no hay una directa, ejecutar_tarea). Si tus reglas no lo permiten, dilo en una frase.' });
      continue;
    }
    if (!calls.length || round === 7) return done(String(reply.content || '').trim() || 'No tengo una respuesta para eso.');
    messages.push({ role: 'assistant', content: reply.content || '', tool_calls: calls });
    for (const call of calls) {
      let args = {};
      try { args = JSON.parse(call.function.arguments || '{}'); } catch {}
      // Derivar: cambia de especialista (instrucción y herramientas) sin salir de la conversación.
      if (call.function.name === 'derivar') {
        const target = AGENTS[args.agente] ? args.agente : 'general';
        current = agentSetup(target); messages[0] = { role: 'system', content: current.prompt };
        if (tools) tools = current.tools;
        if (agents.at(-1) !== current.id) agents.push(current.id);
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: true, agente: current.name, mensaje: 'Ahora atiende ' + current.name + '. Sigue con el pedido del usuario usando sus herramientas.' }) });
        continue;
      }
      let result;
      try { result = await runTool(call.function.name, args); } catch (error) { result = { error: error.message }; }
      steps.push({ tool: call.function.name, args, ui: result?.ui || null });
      usage?.add({ provider, model, action: 'herramienta: ' + call.function.name, tool: true, ok: !result?.error, ms: 0, input: 0, output: 0 });
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result?.data ?? result).slice(0, 6000) });
    }
  }
  return done('No pude terminar la respuesta.');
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

module.exports = { needsPush, quotaKey, quotaShared, modelLabel, FREE_NAMES, AGENTS, pickAgent, agentSetup, canFallback, PROGRAMS, PROVIDERS, AiKeys, UsageLog, readLimits, filterModels, sortModels, complete, runAgent, openRouterLogin, pkce, TOOLS, TOOL_PAGES, REPAIR_IDS, QUICK_REPAIRS, SERVICES, TOOL_LEVEL, SYSTEM_PROMPT, LIMITS };
