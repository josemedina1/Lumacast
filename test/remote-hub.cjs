// Central de conexión remota (server/remoto/hub.js) en este equipo, para pruebas: mismo código, con
// «ws» en vez de Cloudflare.
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { WebSocketServer } = require('ws');
module.exports = async function startHub(env = {}) {
  const { Hub } = await import(pathToFileURL(path.join(__dirname, '..', 'server', 'remoto', 'hub.js')).href);
  const data = new Map(), sockets = new Set(), log = [];
  const store = { get: async key => structuredClone(data.get(key)), put: async (key, value) => { data.set(key, structuredClone(value)); }, delete: async key => data.delete(key) };
  const { Relay } = await import(pathToFileURL(path.join(__dirname, '..', 'server', 'remoto', 'relay.js')).href), relays = new Map(), stats = { bytes: 0, sample: [] };
  const hub = new Hub({ store, env, sockets: () => [...sockets] });
  const server = http.createServer(), wss = new WebSocketServer({ server });
  wss.on('connection', (ws, request) => {
    if (request.url === '/paso') {
      const [sid, key] = String(request.headers['x-luma-paso']).split('.'); if (!relays.has(sid)) relays.set(sid, new Relay({ check: (id, value) => hub.relaySide(id, value), spend: count => hub.relaySpend(count) }));
      const relay = relays.get(sid); ws.on('message', (data, binary) => { stats.bytes += data.length; stats.messages = (stats.messages || 0) + 1; if (stats.sample.length < 400) stats.sample.push(Buffer.from(data)); relay.message(ws, binary ? data : data.toString()); }); ws.on('close', () => relay.leave(ws)); ws.on('error', () => {}); void relay.join(ws, sid, key); return;
    }
    let attachment; ws.serializeAttachment = value => { attachment = structuredClone(value); }; ws.deserializeAttachment = () => attachment;
    sockets.add(ws); ws.on('close', () => sockets.delete(ws)); ws.on('error', () => {});
    ws.on('message', raw => { const text = raw.toString(); if (text === 'ping') return ws.send('pong'); log.push(text); void hub.message(ws, text); });
    hub.open(ws, '127.0.0.1');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `ws://127.0.0.1:${server.address().port}`, hub, data, log, relays, stats, close() { for (const ws of sockets) ws.terminate(); wss.close(); server.close(); } };
};
