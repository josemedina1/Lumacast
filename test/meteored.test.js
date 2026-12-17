const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MeteoredClient, KeyStore, describeSymbol, pickLocation, currentHour, safeUrl, plan, DAILY_BUDGET, DAILY_LIMIT, MONTHLY_PLACES } = require('../src/meteored');
const { WeatherService, compass } = require('../src/widget-services');

const HOUR = 3600 * 1000;
const fakeCrypto = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from('enc:' + Buffer.from(text).toString('base64')), decryptString: buf => Buffer.from(String(buf).slice(4), 'base64').toString() };
function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'luma-meteored-')); }
function hours(start, count = 24) {
  return Array.from({ length: count }, (_, i) => ({ end: start + (i + 1) * HOUR, symbol: { value: i % 2 ? 1 : 12, night: false }, temperature: { value: 10 + i + .4, feels_like: 9 + i }, wind: { speed: 12, gust: 20, direction: 'SO' }, precipitation: { probability: 30, total: 0 }, humidity: 55, pressure: 1015, snow: { snowline: 3000 }, uv_index_max: 4, clouds: 20 }));
}
function setup({ now = { t: Date.UTC(2026, 11, 17, 15, 20) }, key = 'abcdefghijklmnop1234', budget } = {}) {
  const dir = tempDir(), calls = [];
  const dayStart = now.t - (now.t % (24 * HOUR));
  const fetch = async (url, options) => {
    calls.push({ url, key: options.headers['x-api-key'] });
    if (url.includes('/location/')) return { ok: true, status: 200, json: async () => ({ ok: true, data: { locations: [{ hash: 'h-arg', name: 'Providencia', description: 'Argentina', country_name: 'Argentina' }, { hash: 'h-cl', name: 'Providencia', description: 'Región Metropolitana, Chile', country_name: 'Chile' }] } }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, data: { hash: 'h-cl', name: 'Providencia', url: 'https://www.meteored.cl/tiempo-en_Providencia.html', start: dayStart, hours: hours(dayStart) } }) };
  };
  const keyStore = new KeyStore({ file: path.join(dir, 'k'), crypto: fakeCrypto });
  if (key) keyStore.set(key);
  const client = new MeteoredClient({ fetch, keyStore, stateFile: path.join(dir, 'state.json'), now: () => now.t, ...(budget ? { budget } : {}) });
  return { client, calls, now, dir, keyStore, fetch };
}
const place = { city: 'Providencia', country: 'Chile', lat: -33.43, lon: -70.61, source: 'gps' };

test('Meteored: el presupuesto queda bajo el límite gratuito de 50', () => {
  assert.equal(DAILY_LIMIT, 50);
  assert.ok(DAILY_BUDGET < DAILY_LIMIT);
});

test('Meteored: busca la comuna una vez, usa el pronóstico por hora y lo reutiliza', async () => {
  const { client, calls, now } = setup();
  const first = await client.weather(place);
  assert.equal(first.provider, 'Meteored');
  assert.equal(first.city, 'Providencia');
  assert.equal(first.temperature, 25); // 15:20 → hora 15 (10 + 15 + .4)
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.endsWith('/api/forecast/v2/hourly/h-cl'), 'elige la Providencia de Chile');
  assert.equal(calls[0].key, 'abcdefghijklmnop1234');
  now.t += 30 * 60 * 1000; // media hora después: sin consultas nuevas, hora siguiente desde la caché
  const later = await client.weather(place);
  assert.equal(calls.length, 2);
  assert.equal(later.temperature, 25); // 15:50: misma hora, sin consultar
  now.t += 20 * 60 * 1000; // pasaron 50 min: renueva solo el pronóstico
  await client.weather(place);
  assert.equal(calls.length, 3);
});

test('Meteored: nunca supera el presupuesto diario aunque se consulte cada 5 minutos', async () => {
  const { client, calls, now } = setup();
  for (let i = 0; i < 24 * 12; i++) { await client.weather(place).catch(() => null); now.t += 5 * 60 * 1000; }
  assert.ok(calls.length <= DAILY_BUDGET, 'consultas en 24 h: ' + calls.length);
  assert.ok(calls.length >= 24, 'renueva al menos una vez por hora: ' + calls.length);
});

test('Meteored: con el presupuesto agotado sigue mostrando lo guardado y avisa', async () => {
  const { client, calls } = setup({ budget: 2 });
  await client.weather(place);
  const cached = await client.forecast('h-cl', { force: true });
  assert.equal(cached.hash, 'h-cl');
  assert.equal(calls.length, 2);
  await assert.rejects(client.call('/api/location/v1/search/txt/x'), error => error.code === 'budget');
});

test('Meteored: el registro de consultas sobrevive a reiniciar la app', async () => {
  const { client, dir, keyStore, now, fetch } = setup();
  await client.weather(place);
  const again = new MeteoredClient({ fetch, keyStore, stateFile: path.join(dir, 'state.json'), now: () => now.t });
  assert.equal(again.usage().used, 2);
  now.t += 25 * HOUR;
  assert.equal(again.usage().used, 0);
});

test('Meteored: tras un error espera antes de reintentar', async () => {
  const { client, now, calls } = setup();
  client.fetch = async url => { calls.push({ url }); return { ok: false, status: 500, json: async () => ({}) }; };
  await assert.rejects(client.weather(place));
  await assert.rejects(client.weather(place), error => error.code === 'paused');
  assert.equal(calls.length, 1);
  now.t += 16 * 60 * 1000;
  await assert.rejects(client.weather(place));
  assert.equal(calls.length, 2);
});

test('Meteored: clave rechazada y clave cifrada en disco', async () => {
  const { client, keyStore, dir } = setup();
  assert.ok(!fs.readFileSync(path.join(dir, 'k'), 'utf8').includes('abcdefghijklmnop1234'), 'la clave no queda en texto plano');
  assert.equal(keyStore.get(), 'abcdefghijklmnop1234');
  client.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await assert.rejects(client.weather(place), error => error.code === 'key');
  assert.throws(() => keyStore.set('corta'), /formato/);
  keyStore.clear();
  assert.equal(client.configured, false);
});

test('Meteored: símbolos, lugares, horas y enlaces', () => {
  assert.deepEqual(describeSymbol(1), { text: 'Despejado', icon: 'sun' });
  assert.deepEqual(describeSymbol(1, true), { text: 'Despejado', icon: 'moon' });
  assert.equal(describeSymbol(34).icon, 'storm');
  assert.equal(describeSymbol(99).icon, 'cloud');
  assert.equal(pickLocation([{ hash: 'a', name: 'Maipú', country_name: 'Argentina' }, { hash: 'b', name: 'Maipu', country_name: 'Chile' }], 'Maipú', 'Chile').hash, 'b');
  assert.equal(pickLocation([], 'x'), null);
  assert.equal(currentHour({ hours: [{ end: 2 * HOUR }, { end: 3 * HOUR }] }, 2.5 * HOUR).end, 3 * HOUR);
  assert.equal(currentHour({ hours: [{ end: 2 * HOUR }] }, 5 * HOUR), null);
  assert.equal(safeUrl('https://www.meteored.cl/tiempo-en_x.html'), 'https://www.meteored.cl/tiempo-en_x.html');
  assert.equal(safeUrl('https://www.tiempo.com/lorca.htm'), 'https://www.tiempo.com/lorca.htm');
  assert.equal(safeUrl('javascript:alert(1)'), 'https://www.meteored.cl/');
  assert.equal(safeUrl('https://evil.example/meteored.cl'), 'https://www.meteored.cl/');
  assert.equal(compass(225), 'SO');
  assert.equal(compass(undefined), '');
});

test('Clima: usa Meteored con clave y Open-Meteo sin ella', async () => {
  const { client } = setup();
  const openMeteo = async url => ({ ok: true, json: async () => url.includes('open-meteo') ? { current: { temperature_2m: 18.2, apparent_temperature: 17, relative_humidity_2m: 40, wind_speed_10m: 9, wind_direction_10m: 90, weather_code: 0, is_day: 1 } } : {} });
  const updates = [];
  const service = new WeatherService({ fetch: openMeteo, meteored: client, locate: async () => ({ ...place }), onUpdate: data => updates.push(data) });
  service.resolvePlace = async () => ({ ...place });
  assert.equal((await service.refresh()).provider, 'Meteored');
  client.keyStore.clear();
  const fallback = await service.reload();
  assert.equal(fallback.provider, 'Open-Meteo');
  assert.equal(fallback.temperature, 18);
  assert.equal(fallback.wind.direction, 'E');
});

test('Meteored: con la clave compartida entre equipos el límite se reparte', async () => {
  assert.deepEqual(plan(1), { machines: 1, budget: 45, refreshMs: 45 * 60 * 1000 });
  assert.equal(plan(2).budget, 22);
  assert.ok(plan(3).refreshMs >= 2 * HOUR, 'con 3 equipos se renueva cada 2 h o más');
  assert.equal(plan(99).machines, 6);
  for (let n = 1; n <= 6; n++) {
    const { budget, refreshMs } = plan(n);
    assert.ok(n * budget <= DAILY_BUDGET, 'el total de todos los equipos queda bajo el límite con ' + n);
    assert.ok(Math.ceil(24 * HOUR / refreshMs) + 3 <= budget, 'las renovaciones del día caben en la parte de cada equipo con ' + n);
  }
  // Simulación: 3 equipos con la misma clave consultando cada 5 minutos durante 24 h.
  let total = 0;
  for (let machine = 0; machine < 3; machine++) {
    const { client, calls, now } = setup();
    client.setMachines(3);
    for (let i = 0; i < 24 * 12; i++) { await client.weather(place).catch(() => null); now.t += 5 * 60 * 1000; }
    assert.ok(calls.length <= 15, 'equipo ' + machine + ': ' + calls.length);
    total += calls.length;
  }
  assert.ok(total <= DAILY_LIMIT, 'total entre los 3 equipos: ' + total);
});

test('Meteored: no pasa de los lugares distintos del mes', async () => {
  const { client, now } = setup();
  for (let i = 0; i < MONTHLY_PLACES; i++) { await client.forecast('lugar-' + i); now.t += 60 * 1000; }
  await assert.rejects(client.forecast('otro'), error => error.code === 'places');
  await client.forecast('lugar-0', { force: true }); // uno ya usado sigue disponible
  now.t += 31 * 24 * HOUR;
  await client.forecast('otro'); // al mes siguiente se libera
  assert.equal(client.usage().places, 1); // los de hace más de 30 días ya no cuentan
});
