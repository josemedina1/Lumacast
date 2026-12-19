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
