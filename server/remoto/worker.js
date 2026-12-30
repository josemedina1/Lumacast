// Conexión remota de LumaCast en Cloudflare Workers: un Durable Object mantiene las conexiones
// (WebSocket con hibernación: no consume mientras nadie habla). La lógica está en hub.js.
import { DurableObject } from 'cloudflare:workers';
import { Hub } from './hub.js';
import { Relay } from './relay.js';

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
  relaySide(sid, key) { return this.hub.relaySide(sid, key); }
  relaySpend(count) { return this.hub.relaySpend(count); }
  async alarm() {
    for (const prefix of ['n:', 's:']) await this.hub.cleanup(await this.ctx.storage.list({ prefix }));
    await this.ctx.storage.setAlarm(Date.now() + 86400000);
  }
}

// Un objeto por sesión, lo más cerca posible de Sudamérica. Vive solo mientras los dos lo usan.
export class Paso extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); const central = () => env.CENTRAL.get(env.CENTRAL.idFromName('central'));
    this.relay = new Relay({ check: (sid, key) => central().relaySide(sid, key), spend: count => central().relaySpend(count) });
  }
  async fetch(request) {
    const [sid, key] = (request.headers.get('X-Luma-Paso') || '').split('.'), [client, server] = Object.values(new WebSocketPair());
    server.accept(); server.binaryType = 'arraybuffer'; server.addEventListener('message', event => this.relay.message(server, event.data));
    for (const type of ['close', 'error']) server.addEventListener(type, () => { this.ctx.waitUntil(this.relay.leave(server)); try { server.close(); } catch { /* ya cerrada */ } });
    await this.relay.join(server, sid, key); return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/enlace' && url.pathname !== '/paso') return new Response('Conexión remota de LumaCast', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Falta WebSocket', { status: 426 });
    // Las páginas web mandan Origin; LumaCast no. Así ningún sitio puede usar este servicio.
    if (request.headers.get('Origin')) return new Response('No permitido', { status: 403 });
    if (url.pathname === '/paso') {
      const [sid] = (request.headers.get('X-Luma-Paso') || '').split('.'); if (!/^[0-9a-f-]{36}$/.test(sid)) return new Response('No permitido', { status: 403 });
      return env.PASO.get(env.PASO.idFromName(sid), { locationHint: 'sam' }).fetch(request);
    }
    return env.CENTRAL.get(env.CENTRAL.idFromName('central')).fetch(request);
  }
};
