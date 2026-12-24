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
  const hub = new Hub({ store, env, sockets: () => [...sockets] });
  const server = http.createServer(), wss = new WebSocketServer({ server });
  wss.on('connection', ws => {
    let attachment; ws.serializeAttachment = value => { attachment = structuredClone(value); }; ws.deserializeAttachment = () => attachment;
    sockets.add(ws); ws.on('close', () => sockets.delete(ws)); ws.on('error', () => {});
    ws.on('message', raw => { const text = raw.toString(); if (text === 'ping') return ws.send('pong'); log.push(text); void hub.message(ws, text); });
    hub.open(ws, '127.0.0.1');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `ws://127.0.0.1:${server.address().port}`, hub, data, log, close() { for (const ws of sockets) ws.terminate(); wss.close(); server.close(); } };
};
