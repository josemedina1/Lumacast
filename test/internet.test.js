const test = require('node:test');
const assert = require('node:assert/strict');
const { rateSpeed, rateStability, jitter, mbps, StabilityMonitor } = require('../src/internet');

test('velocidad: calidad según el plan contratado', () => {
  assert.equal(rateSpeed({ download: 85, upload: 40, ping: 12, jitter: 3 }, { mbps: 100, kind: 'hogar' }).level, 'buena');
  assert.equal(rateSpeed({ download: 50, upload: 40, ping: 12, jitter: 3 }, { mbps: 100, kind: 'hogar' }).level, 'media');
  assert.equal(rateSpeed({ download: 20, upload: 40, ping: 12, jitter: 3 }, { mbps: 100, kind: 'hogar' }).level, 'mala');
  // Empresa: la subida también cuenta (planes simétricos).
  const business = rateSpeed({ download: 95, upload: 20, ping: 10, jitter: 2 }, { mbps: 100, kind: 'empresa' });
  assert.equal(business.level, 'mala'); assert.match(business.reason, /subida al 20%/);
  // Sin plan: valores generales; latencia alta baja la nota.
  assert.equal(rateSpeed({ download: 60, upload: 10, ping: 20, jitter: 2 }).level, 'buena');
  assert.equal(rateSpeed({ download: 60, upload: 10, ping: 200, jitter: 2 }).level, 'media');
  assert.equal(rateSpeed({ download: 10, upload: 5, ping: 20, jitter: 2 }).level, 'mala');
  assert.equal(rateSpeed(null), null);
});

test('estabilidad: pérdida, variación y cortes', () => {
  const steady = Array.from({ length: 20 }, () => ({ ms: 20 }));
  assert.equal(rateStability(steady).level, 'estable');
  assert.equal(rateStability(steady.slice(0, 2)).level, 'midiendo');
  const cut = [...steady.slice(0, 8), { ms: null }, { ms: null }, { ms: null }, ...steady.slice(0, 9)];
  const result = rateStability(cut);
  assert.equal(result.level, 'inestable'); assert.equal(result.cuts, 1); assert.equal(result.loss, 15);
  const jumpy = Array.from({ length: 20 }, (_, i) => ({ ms: i % 2 ? 20 : 90 }));
  assert.equal(rateStability(jumpy).level, 'variable');
  assert.equal(jitter([10, 20, 10]), 10);
  assert.equal(Math.round(mbps(12.5e6, 1000)), 100);
});

test('monitor: mide cada destino y quita los que ya no están (VPN desconectada)', async () => {
  let vpn = true; const seen = [];
  const monitor = new StabilityMonitor({
    targets: () => [{ id: 'internet', label: 'Internet' }, ...(vpn ? [{ id: 'vpn', label: 'VPN' }] : [])],
    probe: async target => (target.id === 'vpn' ? null : 15), onSample: series => seen.push(series)
  });
  await monitor.tick(); await monitor.tick();
  assert.deepEqual(seen.at(-1).map(item => item.id), ['internet', 'vpn']);
  assert.equal(seen.at(-1)[1].loss, 100);
  vpn = false; await monitor.tick();
  assert.deepEqual(seen.at(-1).map(item => item.id), ['internet']);
  assert.equal(monitor.series.has('vpn'), false);
});

const http = require('node:http'), { SpeedTest, sustained } = require('../src/internet');
// Dos servidores locales a velocidad conocida, en lugar de los reales.
async function speedLab({ cloudflare = 200, datapacket = 200, up = 200 } = {}) {
  const served = [], server = http.createServer((request, response) => {
    const host = request.headers.host, upload = request.method === 'POST', status = upload ? up : host.includes('cloudflare') ? cloudflare : datapacket; served.push([host, status]);
    if (status !== 200) { response.writeHead(status); return response.end(); }
    if (upload) { request.resume(); return request.on('end', () => response.end('ok')); }
    response.writeHead(200); const timer = setInterval(() => response.write(Buffer.alloc(12500)), 10); response.on('close', () => clearInterval(timer)); response.on('error', () => {});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const test = new SpeedTest({ request: ({ host, ca, ...options }) => http.request({ ...options, host: '127.0.0.1', port: server.address().port, headers: { ...options.headers, Host: host } }), resolve: async host => host, connect: async ({ host }) => (host.includes('cloudflare') ? 20 : 8), seconds: { download: 2.5, upload: 2 }, warmUp: 0.5 });
  return { test, served, close: () => { server.closeAllConnections(); server.close(); } };
}
test('test de velocidad: velocidad sostenida sin el arranque', () => {
  const marks = [[0, 0]]; for (let i = 1; i <= 36; i++) marks.push([i * 250, marks.at(-1)[1] + (i <= 8 ? 1e6 : 12.5e6)]);
  assert.equal(Math.round(sustained(marks)), 400); assert.equal(sustained(marks.slice(0, 6)), null);
});
test('test de velocidad: usa los dos servidores y sigue si uno limita', async () => {
  const both = await speedLab(), limited = await speedLab({ cloudflare: 429, up: 429 });
  try {
    const [normal, one] = await Promise.all([both.test.run(), limited.test.run()]);
    // 8 conexiones de 10 Mbps nominales; el temporizador de Windows las deja más lentas, nunca más rápidas.
    assert.ok(normal.download > 2 && normal.download <= 90, String(normal.download)); assert.ok(normal.upload > 0); assert.equal(normal.ping, 8); assert.equal(normal.server, 'Cloudflare + DataPacket · Santiago');
    assert.ok(one.download > 2, String(one.download)); assert.equal(one.server, 'DataPacket · Santiago'); assert.equal(one.upload, null, 'sin subida no se inventa un número');
    assert.ok(limited.served.filter(item => item[1] === 429).length < 20, 'no insiste contra el servidor que limita');
  } finally { both.close(); limited.close(); }
});
test('test de velocidad: sin servidores avisa y se puede detener', async () => {
  const none = await speedLab({ cloudflare: 503, datapacket: 503 }), stopped = await speedLab();
  try { await assert.rejects(none.test.run(), /servidores de prueba/); const run = stopped.test.run(); setTimeout(() => stopped.test.cancel(), 300); await assert.rejects(run, /detenido/); assert.equal(stopped.test.running, false); } finally { none.close(); stopped.close(); }
});
