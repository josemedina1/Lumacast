// Conexión remota de LumaCast en Cloudflare Workers: un Durable Object mantiene las conexiones
// (WebSocket con hibernación: no consume mientras nadie habla). La lógica está en hub.js.
import { DurableObject } from 'cloudflare:workers';
import { Hub } from './hub.js';

export class Central extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.hub = new Hub({ store: ctx.storage, sockets: () => ctx.getWebSockets(), env });
    // Los latidos se responden sin despertar el objeto.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  async fetch(request) {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    this.hub.open(server, request.headers.get('cf-connecting-ip') || 'local');
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 86400000);
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, text) { return this.hub.message(ws, text); }
  webSocketClose(ws, code) { try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* ya cerrada */ } }
  async alarm() {
    for (const prefix of ['n:', 's:']) await this.hub.cleanup(await this.ctx.storage.list({ prefix }));
    await this.ctx.storage.setAlarm(Date.now() + 86400000);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/enlace') return new Response('Conexión remota de LumaCast', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Falta WebSocket', { status: 426 });
    // Las páginas web mandan Origin; LumaCast no. Así ningún sitio puede usar este servicio.
    if (request.headers.get('Origin')) return new Response('No permitido', { status: 403 });
    return env.CENTRAL.get(env.CENTRAL.idFromName('central')).fetch(request);
  }
};
