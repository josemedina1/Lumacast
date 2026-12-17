// Clima de Meteored (API oficial, plan gratuito: 50 consultas al día por clave).
// - La clave la pega cada usuario en Configuración y se guarda cifrada en este equipo
//   (safeStorage de Windows). Nunca va en el código ni en el repositorio (términos de la API).
// - Presupuesto: como máximo DAILY_BUDGET consultas en cualquier ventana de 24 h (deja margen
//   bajo el límite de 50). El registro de consultas se guarda en disco y sobrevive a reinicios.
// - Una consulta del pronóstico por hora trae todo el día: entre consultas, la hora actual se
//   toma de lo ya descargado. El pronóstico se renueva cada REFRESH_MS; el lugar (hash de la
//   comuna) se guarda 14 días, el máximo de caché que permiten los términos.
const fs = require('node:fs');
const path = require('node:path');

const API = 'https://api.meteored.com';
const DAILY_LIMIT = 50, DAILY_BUDGET = 45, DAY_MS = 24 * 60 * 60 * 1000;
const REFRESH_MS = 45 * 60 * 1000, CACHE_MAX_MS = 14 * DAY_MS;
// El plan gratuito también limita a 10 lugares distintos por mes: se usan como máximo 8 en
// 30 días (margen para buscar la comuna). Un lugar nuevo por encima del límite usa Open-Meteo.
const MONTHLY_PLACES = 8, MONTH_MS = 30 * DAY_MS, MAX_MACHINES = 6;
// Presupuesto de este equipo cuando varios equipos comparten la misma clave (el límite de 50 es
// por clave): se reparte en partes iguales y el pronóstico se renueva con menos frecuencia.
function plan(machines = 1) {
  const count = Math.min(MAX_MACHINES, Math.max(1, Math.round(Number(machines)) || 1));
  const budget = Math.floor(DAILY_BUDGET / count);
  // Se reservan 3 consultas para buscar la comuna o reintentar; el resto cubre las 24 horas.
  const refreshMs = Math.max(REFRESH_MS, Math.ceil(DAY_MS / Math.max(1, budget - 3) / 60000) * 60000);
  return { machines: count, budget, refreshMs };
}
// Tras un fallo no se reintenta enseguida (cada intento cuenta para el límite diario).
const RETRY_MS = 15 * 60 * 1000, REJECTED_MS = 60 * 60 * 1000;

// Símbolos de Meteored (1-41) en español con el icono de la barra.
const SYMBOLS = {
  1: ['Despejado', 'sun'], 2: ['Nubes altas', 'partly'], 3: ['Nubes dispersas', 'partly'], 4: ['Parcialmente nublado', 'partly'],
  5: ['Cubierto', 'cloud'], 6: ['Bruma de polvo', 'fog'], 7: ['Bruma de polvo', 'fog'], 8: ['Neblina', 'fog'], 9: ['Niebla', 'fog'],
  10: ['Tormenta seca', 'storm'], 11: ['Tormenta seca', 'storm'], 12: ['Lluvia débil', 'rain'], 13: ['Lluvia débil', 'rain'],
  14: ['Lluvia moderada', 'rain'], 15: ['Lluvia moderada', 'rain'], 16: ['Lluvia con polvo', 'rain'], 17: ['Lluvia con polvo', 'rain'],
  18: ['Lluvia helada', 'rain'], 19: ['Lluvia helada', 'rain'], 20: ['Agua nieve', 'snow'], 21: ['Agua nieve', 'snow'],
  22: ['Agua nieve con polvo', 'snow'], 23: ['Agua nieve con polvo', 'snow'], 24: ['Nieve', 'snow'], 25: ['Nieve', 'snow'],
  26: ['Nieve con polvo', 'snow'], 27: ['Nieve con polvo', 'snow'], 28: ['Lluvia intensa', 'rain'], 29: ['Lluvia intensa', 'rain'],
  30: ['Agua nieve intensa', 'snow'], 31: ['Agua nieve intensa', 'snow'], 32: ['Nevada intensa', 'snow'], 33: ['Nevada intensa', 'snow'],
  34: ['Tormenta', 'storm'], 35: ['Tormenta', 'storm'], 36: ['Granizo', 'storm'], 37: ['Granizo', 'storm'],
  38: ['Tormenta con granizo', 'storm'], 39: ['Tormenta con granizo', 'storm'], 40: ['Tormenta de polvo', 'fog'], 41: ['Ventisca', 'snow']
};
function describeSymbol(value, night = false) {
  const [text, icon] = SYMBOLS[Number(value)] || ['Clima', 'cloud'];
  if (night && icon === 'sun') return { text: 'Despejado', icon: 'moon' };
  if (night && icon === 'partly') return { text, icon: 'partly-night' };
  return { text, icon };
}
const fold = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
// Lugar más adecuado para la comuna: mismo nombre y país; si no, el primero del país; si no, el primero.
function pickLocation(locations, name, country) {
  const list = Array.isArray(locations) ? locations.filter(item => item?.hash) : [];
  const inCountry = item => !country || fold(item.country_name) === fold(country) || fold(item.description).includes(fold(country));
  return list.find(item => fold(item.name) === fold(name) && inCountry(item)) || list.find(inCountry) || list[0] || null;
}
// Hora del pronóstico que contiene `now` (cada hora trae su fin, `end`, en milisegundos).
function currentHour(forecast, now = Date.now()) {
  const hours = forecast?.hours || [];
  return hours.find(hour => Number(hour.end) > now && Number(hour.end) - 3600 * 1000 <= now) || null;
}

// Clave cifrada con safeStorage (DPAPI en Windows). `crypto` se inyecta para las pruebas.
class KeyStore {
  constructor({ file, crypto }) { Object.assign(this, { file, crypto }); }
  has() { try { return fs.statSync(this.file).size > 0; } catch { return false; } }
  get() {
    try { return this.crypto.decryptString(fs.readFileSync(this.file)).trim() || null; } catch { return null; }
  }
  set(key) {
    const value = String(key || '').trim();
    if (!/^[\w.-]{16,200}$/.test(value)) throw new Error('La clave de Meteored no tiene un formato válido.');
    if (!this.crypto.isEncryptionAvailable()) throw new Error('Windows no permite cifrar la clave en este equipo.');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, this.crypto.encryptString(value));
  }
  clear() { try { fs.rmSync(this.file, { force: true }); } catch {} }
}

class MeteoredClient {
  constructor({ fetch, keyStore, stateFile, now = () => Date.now(), budget = null }) {
    Object.assign(this, { fetch, keyStore, stateFile, now, fixedBudget: budget });
    this.state = this.load(); this.pausedUntil = 0;
  }
  get plan() { return plan(this.state.machines); }
  get budget() { return this.fixedBudget ?? this.plan.budget; }
  get refreshMs() { return this.plan.refreshMs; }
  // Cuántos equipos usan la misma clave (1 a 6).
  setMachines(value) { this.state.machines = plan(value).machines; this.save(); return this.plan; }
  // Clave nueva: se vuelve a intentar de inmediato.
  resume() { this.pausedUntil = 0; }
  get configured() { return this.keyStore.has(); }
  // ---- Estado en disco: consultas de las últimas 24 h, lugares y último pronóstico ----
  load() {
    try {
      const value = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      return {
        calls: Array.isArray(value.calls) ? value.calls.filter(Number.isFinite) : [], places: value.places || {}, forecast: value.forecast || null,
        used: value.used && typeof value.used === 'object' ? value.used : {}, machines: plan(value.machines).machines
      };
    } catch { return { calls: [], places: {}, forecast: null, used: {}, machines: 1 }; }
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify(this.state));
    } catch {}
  }
  prune() {
    const now = this.now();
    this.state.calls = this.state.calls.filter(at => now - at < DAY_MS);
    for (const [key, place] of Object.entries(this.state.places)) if (now - place.at >= CACHE_MAX_MS) delete this.state.places[key];
    if (this.state.forecast && now - this.state.forecast.at >= CACHE_MAX_MS) this.state.forecast = null;
    for (const [hash, at] of Object.entries(this.state.used)) if (now - at >= MONTH_MS) delete this.state.used[hash];
  }
  usage() {
    this.prune();
    return { used: this.state.calls.length, budget: this.budget, limit: DAILY_LIMIT, machines: this.plan.machines, refreshMinutes: Math.round(this.refreshMs / 60000), places: Object.keys(this.state.used).length, placesLimit: MONTHLY_PLACES };
  }
  canCall() { return this.usage().used < this.budget && this.now() >= this.pausedUntil; }
  // Una consulta a la API (cuenta para el presupuesto aunque falle).
  async call(route) {
    const key = this.keyStore.get();
    if (!key) throw Object.assign(new Error('Falta la clave de Meteored.'), { code: 'no-key' });
    if (this.usage().used >= this.budget) throw Object.assign(new Error('Se alcanzó el máximo de consultas diarias.'), { code: 'budget' });
    if (this.now() < this.pausedUntil) throw Object.assign(new Error('Meteored en pausa tras un error.'), { code: 'paused' });
    this.state.calls.push(this.now()); this.save();
    try { return await this.request(route, key); }
    catch (error) { this.pausedUntil = this.now() + (error.code ? REJECTED_MS : RETRY_MS); throw error; }
  }
  async request(route, key) {
    const response = await this.fetch(API + route, { headers: { 'x-api-key': key, Accept: 'application/json' }, cache: 'no-store' });
    if (response.status === 401 || response.status === 403) throw Object.assign(new Error('Meteored rechazó la clave.'), { code: 'key' });
    if (response.status === 429) throw Object.assign(new Error('Meteored limitó las consultas por hoy.'), { code: 'budget' });
    if (!response.ok) throw new Error('Meteored respondió ' + response.status);
    const body = await response.json();
    if (!body?.ok) throw new Error(body?.info?.message || 'Respuesta inválida de Meteored');
    return body.data;
  }
  // Lugar de Meteored para la comuna (se guarda 14 días).
  async location(name, country = '') {
    const id = fold(name) + '|' + fold(country);
    const cached = this.state.places[id];
    if (cached) return cached;
    const data = await this.call('/api/location/v1/search/txt/' + encodeURIComponent(name));
    const found = pickLocation(data?.locations, name, country);
    if (!found) throw new Error('Meteored no encontró ' + name);
    this.state.places[id] = { hash: found.hash, name: found.name, at: this.now() };
    this.save();
    return this.state.places[id];
  }
  // Pronóstico por hora de hoy: se reutiliza el guardado si es reciente y cubre la hora actual.
  async forecast(hash, { force = false } = {}) {
    const now = this.now(), saved = this.state.forecast;
    const fresh = saved && saved.hash === hash && now - saved.at < this.refreshMs && currentHour(saved, now);
    if (fresh && !force) return saved;
    this.prune();
    if (!(hash in this.state.used) && Object.keys(this.state.used).length >= MONTHLY_PLACES) {
      throw Object.assign(new Error('Se alcanzó el máximo de lugares distintos del mes.'), { code: 'places' });
    }
    try {
      const data = await this.call('/api/forecast/v2/hourly/' + encodeURIComponent(hash));
      this.state.forecast = { hash, name: data.name, url: data.url, hours: data.hours || [], at: now };
      this.state.used[hash] = now;
      this.save();
      return this.state.forecast;
    } catch (error) {
      // Sin presupuesto o sin red: se sigue mostrando lo guardado mientras cubra la hora actual.
      if (saved && saved.hash === hash && currentHour(saved, now)) return saved;
      throw error;
    }
  }
  // Clima actual para la comuna `place` ({ city, country }).
  async weather(place) {
    const location = await this.location(place.city, place.country);
    const forecast = await this.forecast(location.hash);
    const hour = currentHour(forecast, this.now());
    if (!hour) throw new Error('El pronóstico de Meteored no cubre la hora actual.');
    const { text, icon } = describeSymbol(hour.symbol?.value, hour.symbol?.night);
    return {
      ok: true, provider: 'Meteored', url: safeUrl(forecast.url),
      temperature: Math.round(hour.temperature?.value), feelsLike: Math.round(hour.temperature?.feels_like),
      humidity: hour.humidity, wind: { speed: Math.round(hour.wind?.speed ?? 0), direction: hour.wind?.direction || '' },
      uv: hour.uv_index_max, rain: hour.precipitation?.probability, text, icon, city: place.city, updatedAt: forecast.at
    };
  }
}
// Solo enlaces https de Meteored y sus sitios (tiempo.com, theweather.com…).
function safeUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && /(^|\.)(meteored\.[a-z.]+|tiempo\.com|theweather\.com|ilmeteo\.net|meteored\.com)$/.test(url.hostname) ? url.href : 'https://www.meteored.cl/';
  } catch { return 'https://www.meteored.cl/'; }
}

module.exports = { MeteoredClient, KeyStore, describeSymbol, pickLocation, currentHour, safeUrl, plan, DAILY_LIMIT, DAILY_BUDGET, REFRESH_MS, MONTHLY_PLACES };
