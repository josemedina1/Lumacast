const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OpenWeatherClient, KeyStore, iconFor, describe, cityUrl, safeUrl, CACHE_MS, DAILY_BUDGET } = require('../src/openweather');
const { WeatherService } = require('../src/widget-services');

const KEY = 'abcdef0123456789abcdef0123456789';
const fakeCrypto = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from('enc:' + Buffer.from(text).toString('base64')), decryptString: buf => Buffer.from(String(buf).slice(4), 'base64').toString() };
const place = { city: 'Providencia', country: 'Chile', lat: -33.4312, lon: -70.6093, source: 'gps' };
const sample = { id: 3875139, weather: [{ id: 801, description: 'algo de nubes', icon: '02d' }], main: { temp: 21.6, feels_like: 20.4, humidity: 41 }, wind: { speed: 3, deg: 225 } };
function setup({ status = 200, body = sample } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'luma-ow-')), calls = [], now = { t: Date.UTC(2026, 11, 17, 15) };
  const keyStore = new KeyStore({ file: path.join(dir, 'k'), crypto: fakeCrypto });
  keyStore.set(KEY);
  const client = new OpenWeatherClient({ fetch: async url => { calls.push(url); return { ok: status === 200, status, json: async () => body }; }, keyStore, stateFile: path.join(dir, 'state.json'), now: () => now.t });
  return { client, calls, now, dir, keyStore };
}

test('OpenWeather: consulta por coordenadas en °C y español, con la comuna detectada', async () => {
  const { client, calls } = setup();
  const result = await client.weather(place);
  assert.equal(calls.length, 1);
  const url = new URL(calls[0]);
  assert.equal(url.origin + url.pathname, 'https://api.openweathermap.org/data/2.5/weather');
  assert.deepEqual([url.searchParams.get('lat'), url.searchParams.get('lon'), url.searchParams.get('units'), url.searchParams.get('lang'), url.searchParams.get('appid')], ['-33.431', '-70.609', 'metric', 'es', KEY]);
  assert.deepEqual({ ...result, updatedAt: 0 }, { ok: true, provider: 'OpenWeather', url: 'https://openweathermap.org/city/3875139', temperature: 22, feelsLike: 20, humidity: 41, wind: { speed: 11, direction: 'SO' }, text: 'Algo de nubes', icon: 'partly', city: 'Providencia', updatedAt: 0 });
});

test('OpenWeather: renueva como máximo cada 10 minutos y respeta el tope diario', async () => {
  const { client, calls, now } = setup();
  for (let i = 0; i < 24 * 12; i++) { await client.weather(place); now.t += 5 * 60 * 1000; } // cada 5 min durante 24 h
  assert.equal(calls.length, 24 * 60 * 60 * 1000 / CACHE_MS, 'una consulta cada 10 minutos');
  assert.ok(calls.length <= DAILY_BUDGET);
  // 50 equipos así: muy por debajo del millón mensual del plan gratuito.
  assert.ok(calls.length * 50 * 30 < 1_000_000);
});

test('OpenWeather: clave rechazada, pausa tras error y último dato mientras tanto', async () => {
  const { client, calls, now } = setup();
  await client.weather(place);
  client.fetch = async url => { calls.push(url); return { ok: false, status: 500, json: async () => ({}) }; };
  now.t += CACHE_MS;
  const stale = await client.weather(place); // falla, pero muestra el dato de hace 10 min
  assert.equal(stale.temperature, 22);
  now.t += 60 * 1000;
  await client.weather(place);
  assert.equal(calls.length, 2, 'en pausa: no reintenta enseguida');
  const rejected = setup({ status: 401, body: { cod: 401 } });
  await assert.rejects(rejected.client.weather(place), error => error.code === 'key' && /2 horas/.test(error.message));
});

test('OpenWeather: la clave queda cifrada y se valida su formato', () => {
  const { keyStore, dir } = setup();
  assert.ok(!fs.readFileSync(path.join(dir, 'k'), 'utf8').includes(KEY));
  assert.equal(keyStore.get(), KEY);
  assert.throws(() => keyStore.set('con espacios y símbolos!'), /formato/);
  keyStore.clear();
  assert.equal(keyStore.has(), false);
});

test('OpenWeather: iconos, textos y enlaces', () => {
  assert.equal(iconFor(800), 'sun');
  assert.equal(iconFor(800, true), 'moon');
  assert.equal(iconFor(802, true), 'partly-night');
  assert.equal(iconFor(804), 'cloud');
  assert.equal(iconFor(211), 'storm');
  assert.equal(iconFor(511), 'snow');
  assert.equal(iconFor(501), 'rain');
  assert.equal(iconFor(741), 'fog');
  assert.equal(describe({ description: 'lluvia ligera' }), 'Lluvia ligera');
  assert.equal(describe({}), 'Clima');
  assert.equal(cityUrl(0), 'https://openweathermap.org/');
  assert.equal(safeUrl('https://openweathermap.org/city/1'), 'https://openweathermap.org/city/1');
  assert.equal(safeUrl('https://evil.example/openweathermap.org'), 'https://openweathermap.org/');
  assert.equal(safeUrl('javascript:alert(1)'), 'https://openweathermap.org/');
});

test('Clima: usa OpenWeather con clave y Open-Meteo sin ella', async () => {
  const { client } = setup();
  const openMeteo = async () => ({ ok: true, json: async () => ({ current: { temperature_2m: 18.2, apparent_temperature: 17, relative_humidity_2m: 40, wind_speed_10m: 9, wind_direction_10m: 90, weather_code: 0, is_day: 1 } }) });
  const service = new WeatherService({ fetch: openMeteo, provider: client, onUpdate: () => {} });
  service.resolvePlace = async () => ({ ...place });
  assert.equal((await service.refresh()).provider, 'OpenWeather');
  client.keyStore.clear();
  const fallback = await service.reload();
  assert.equal(fallback.provider, 'Open-Meteo');
  assert.equal(fallback.temperature, 18);
});

test('Clima: sigue sola la ubicación del equipo; lo buscado es solo una consulta', async () => {
  const meteo = async () => ({ ok: true, json: async () => ({ current: { temperature_2m: 12, apparent_temperature: 11, relative_humidity_2m: 70, wind_speed_10m: 5, wind_direction_10m: 0, weather_code: 3, is_day: 1 } }) });
  const spots = [{ lat: -33.45, lon: -70.66, city: 'Santiago' }, { lat: -36.82, lon: -73.05, city: 'Concepción' }];
  let located = 0;
  const service = new WeatherService({ fetch: meteo, onUpdate: () => {}, locate: async () => ({ ...spots[Math.min(located++, 1)], source: 'gps' }) });
  service.json = async url => url.includes('bigdatacloud') ? {} : (await meteo()).json();
  assert.equal((await service.refresh()).city, 'Santiago');
  // Consultar otro lugar no cambia el clima de la barra.
  const other = await service.lookup({ name: 'Punta Arenas', region: 'Magallanes', country: 'Chile', lat: -53.16, lon: -70.91 });
  assert.equal(other.city, 'Punta Arenas'); assert.equal(other.source, 'search');
  assert.equal(service.last.city, 'Santiago');
  await assert.rejects(() => service.lookup({ name: 'x' }));
  // Cambió la red o pasó el tiempo: se vuelve a ubicar sola.
  service.timer = 1; service.relocate(); await new Promise(resolve => setTimeout(resolve, 20)); service.timer = null;
  assert.equal(service.last.city, 'Concepción');
  assert.ok(WeatherService.PLACE_TTL <= 10 * 60 * 1000);
});
