// Paso de respaldo de la conexión remota: solo entran los dos equipos de una sesión aceptada.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), dgram = require('node:dgram'), { pathToFileURL } = require('node:url');
const { Tunnel, pack, unpack } = require('../src/remote-tunnel');
const server = name => import(pathToFileURL(path.join(__dirname, '..', 'server', 'remoto', name)).href);
const socket = () => ({ sent: [], code: null, send(data) { this.sent.push(data); }, close(code) { this.code = code; } });
const memory = () => { const data = new Map(); return { data, get: async k => data.get(k), put: async (k, v) => { data.set(k, v); }, delete: async k => { data.delete(k); } }; };

test('los paquetes se agrupan y se separan sin cambios, y los datos cortados no fallan', () => {
  const list = [Buffer.from('a'), Buffer.alloc(1200, 7), Buffer.from('fin')], data = pack(list);
  assert.deepEqual(unpack(data).map(String), list.map(String)); assert.equal(unpack(data.subarray(0, data.length - 1)).length, 2); assert.deepEqual(unpack(Buffer.alloc(1)), []);
});
test('la clave de cada lado vale solo para su sesión aceptada y vigente, con cupo diario', async () => {
  const { Hub } = await server('hub.js'), store = memory(); let now = Date.parse('2026-01-01T10:00:00Z');
  const hub = new Hub({ store, env: {}, sockets: () => [], now: () => now }), sid = crypto.randomUUID(), keys = { tech: crypto.randomUUID(), host: crypto.randomUUID() };
  store.data.set('s:' + sid, { ok: true, until: now + 1000, keys });
  assert.equal(await hub.relaySide(sid, keys.tech), 'tech'); assert.equal(await hub.relaySide(sid, keys.host), 'host');
  for (const bad of ['', undefined, 'x', crypto.randomUUID()]) assert.equal(await hub.relaySide(sid, bad), null);
  assert.equal(await hub.relaySide('no', keys.tech), null); store.data.set('s:' + sid, { ok: false, until: now + 1000, keys }); assert.equal(await hub.relaySide(sid, keys.tech), null);
  store.data.set('s:' + sid, { ok: true, until: now - 1, keys }); assert.equal(await hub.relaySide(sid, keys.tech), null);
  assert.equal(await hub.relaySpend(10), true); assert.equal(await hub.relaySpend(5e6), false); assert.equal(await hub.relaySpend(0), false); now += 86400000; assert.equal(await hub.relaySpend(0), true);
});
test('reenvía solo entre los dos lados y corta a los extraños, lo enorme y lo que pasa el cupo', async () => {
  const { Relay } = await server('relay.js'); let quota = true, now = 0; const relay = new Relay({ check: async (sid, key) => ({ a: 'tech', b: 'host' })[key] || null, spend: async () => quota, now: () => now }), [a, b, c] = [socket(), socket(), socket()];
  await relay.join(a, 's', 'a'); await relay.join(b, 's', 'b'); await relay.join(c, 's', 'c'); assert.equal(c.code, 4003);
  const data = new Uint8Array(10); relay.message(a, data); assert.equal(b.sent[0], data); assert.equal(a.sent.length, 0); relay.message(c, data); relay.message(a, 'texto'); assert.equal(b.sent.length, 1);
  const again = socket(); await relay.join(again, 's', 'a'); assert.equal(a.code, 4001); relay.message(b, data); assert.equal(again.sent.length, 1);
  quota = false; now = 61000; relay.message(again, data); await new Promise(setImmediate); assert.equal(b.code, 4008); const big = socket(); quota = true; await relay.join(big, 's', 'a'); relay.message(big, new Uint8Array(70000)); assert.equal(big.code, 1009);
});
test('lleva paquetes UDP de un lado al otro a través de la central', async () => {
  const hub = await require('./remote-hub.cjs')(), sid = crypto.randomUUID(), keys = { tech: crypto.randomUUID(), host: crypto.randomUUID() }, address = '127.0.0.1', tunnels = [], sockets = [];
  try {
    await hub.hub.store.put('s:' + sid, { ok: true, until: Date.now() + 60000, keys });
    const ports = await Promise.all(['tech', 'host'].map(side => new Promise(resolve => tunnels.push(new Tunnel({ url: hub.url + '/paso', sid, key: keys[side], address, onReady: (candidate, port) => resolve(port) }).start()))));
    const [one, two] = ports.map(() => { const s = dgram.createSocket('udp4'); sockets.push(s); return s; }), got = new Promise(resolve => two.on('message', data => { if (String(data) === 'hola') resolve(true); }));
    two.send('abre', ports[1], address); const timer = setInterval(() => one.send('hola', ports[0], address), 50); assert.equal(await got, true); clearInterval(timer);
  } finally { tunnels.forEach(t => t.stop()); sockets.forEach(s => s.close()); hub.close(); }
});
test('al terminar, los paquetes que aún vienen en camino no causan errores', async () => {
  const { WebSocketServer } = require('ws'), wss = new WebSocketServer({ port: 0, host: '127.0.0.1' }), errors = [], note = error => errors.push(error.message); process.on('uncaughtException', note);
  // Servidor que no deja de enviar mientras se cierra.
  wss.on('connection', ws => { ws.on('error', () => {}); const timer = setInterval(() => { if (ws.readyState < 3) ws._sender.send(pack([Buffer.from('tarde')]), { binary: true, fin: true, mask: false, compress: false }, () => {}); }, 0); ws.on('close', () => clearInterval(timer)); });
  try {
    await new Promise(resolve => wss.once('listening', resolve));
    for (let i = 0; i < 15; i++) { const tunnel = new Tunnel({ url: 'ws://127.0.0.1:' + wss.address().port, sid: 's', key: 'k', address: '127.0.0.1', onReady: () => {} }); tunnel.port = 9; tunnel.start(); await new Promise(resolve => setTimeout(resolve, i * 4)); tunnel.ws?.on('message', () => {}); tunnel.stop(); tunnel.ws?.emit('message', pack([Buffer.from('tarde')])); tunnel.ws?.emit('open'); }
    await new Promise(resolve => setTimeout(resolve, 300)); assert.deepEqual(errors, []);
  } finally { process.off('uncaughtException', note); for (const ws of wss.clients) ws.terminate(); wss.close(); }
});
