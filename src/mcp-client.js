// Conexión del perfil «TI empresa» con InsideOps por MCP (HTTP). La dirección y el token los escribe
// cada usuario en LumaCast: no están en el código. InsideOps aplica los permisos del dueño del token.
const VERSION = '2025-06-18';

function cleanUrl(value) {
  let url; try { url = new URL(String(value || '').trim()); } catch { throw new Error('Escribe la dirección completa de InsideOps (empieza con https://).'); }
  const local = url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if ((url.protocol !== 'https:' && !local) || url.username || url.password) throw new Error('La dirección de InsideOps debe empezar con https:// y no llevar claves.');
  url.hash = '';
  return url.href;
}

// La respuesta puede venir como JSON o como eventos (SSE): se busca la que corresponde al pedido.
function parseReply(text, type, id) {
  const items = /event-stream/i.test(type || '')
    ? text.split(/\r?\n\r?\n/).map(block => block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n')).filter(Boolean)
    : [text];
  for (const item of items) {
    let data; try { data = JSON.parse(item); } catch { continue; }
    for (const message of Array.isArray(data) ? data : [data]) if (message?.id === id) return message;
  }
  return null;
}

class McpClient {
  constructor({ url, token, fetch, timeoutMs = 45000 }) { Object.assign(this, { url: cleanUrl(url), token, fetch, timeoutMs }); this.session = ''; this.next = 0; this.tools = null; this.version = VERSION; }
  async post(body) {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + this.token };
    if (this.session) headers['Mcp-Session-Id'] = this.session;
    if (body.method !== 'initialize') headers['MCP-Protocol-Version'] = this.version;
    let response;
    // Sin redirecciones: el token no debe llegar a otra dirección.
    try { response = await this.fetch(this.url, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs) }); }
    catch (error) { throw new Error(error.name === 'TimeoutError' ? 'InsideOps no respondió a tiempo.' : 'No se pudo conectar con InsideOps. Revisa la dirección y la conexión.'); }
    if (response.status === 401 || response.status === 403) throw new Error('InsideOps rechazó el token. Revísalo en Configuraciones › Perfil.');
    if (response.status === 404 && this.session) { this.session = ''; throw Object.assign(new Error('La sesión de InsideOps venció.'), { expired: true }); }
    if (!response.ok) throw new Error('InsideOps respondió con el error ' + response.status + '.');
    const session = response.headers.get('mcp-session-id'); if (session) this.session = session;
    return response;
  }
  async request(method, params) {
    const id = ++this.next, response = await this.post({ jsonrpc: '2.0', id, method, params });
    const message = parseReply(await response.text(), response.headers.get('content-type'), id);
    if (!message) throw new Error('InsideOps no entregó una respuesta válida: revisa que la dirección sea la de su conexión MCP.');
    if (message.error) throw new Error('InsideOps: ' + String(message.error.message || 'error').slice(0, 300));
    return message.result;
  }
  async connect() {
    this.session = ''; this.tools = null;
    const info = await this.request('initialize', { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: 'LumaCast', version: '1' } });
    if (typeof info?.protocolVersion === 'string') this.version = info.protocolVersion;
    await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    const tools = []; let cursor;
    for (let page = 0; page < 10; page++) { const list = await this.request('tools/list', cursor ? { cursor } : {}); tools.push(...(list?.tools || [])); cursor = list?.nextCursor; if (!cursor) break; }
    this.tools = tools.filter(tool => /^[A-Za-z0-9_-]{1,50}$/.test(tool?.name || '') && tool.inputSchema?.type === 'object').slice(0, 60);
    this.instructions = String(info?.instructions || '').slice(0, 2000);
    return this.tools;
  }
  async call(name, args) {
    if (!this.tools) await this.connect();
    let result;
    try { result = await this.request('tools/call', { name, arguments: args || {} }); }
    // Solo se repite si la sesión venció (InsideOps no alcanzó a hacer nada).
    catch (error) { if (!error.expired) throw error; await this.connect(); result = await this.request('tools/call', { name, arguments: args || {} }); }
    const text = (result?.content || []).filter(item => item.type === 'text').map(item => item.text).join('\n');
    return { ok: !result?.isError, text: text || JSON.stringify(result?.structuredContent || {}) };
  }
}

// ¿Solo lee? Lo que cambia datos (crear, editar, cerrar…) pasa antes por el botón del usuario. Si la
// herramienta no lo declara, solo se confía en un nombre claramente de lectura.
const READ = /^(listar|buscar|ver|obtener|consultar|get|list|search|read|find)(_|$)/i;
const readOnly = tool => (typeof tool?.annotations?.readOnlyHint === 'boolean' ? tool.annotations.readOnlyHint : READ.test(tool?.name || ''));

module.exports = { McpClient, cleanUrl, parseReply, readOnly };
