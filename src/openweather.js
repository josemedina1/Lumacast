// Clima de OpenWeather (API «Current weather», plan gratuito: 60 consultas por minuto y
// 1.000.000 al mes por clave). Consulta directa por latitud y longitud.
// - La clave la pega cada usuario en Configuración → Clima y se guarda cifrada en este equipo
//   (safeStorage de Windows). Nunca va en el código: el repositorio es público.
// - El clima actual se guarda CACHE_MS y se renueva como máximo una vez cada ese tiempo; además
//   hay un tope diario por equipo (DAILY_BUDGET) para que una falla no gaste el cupo de la clave.
//   Con 50 equipos renovando cada 10 minutos son unas 216.000 consultas al mes.
// - Atribución obligatoria del plan gratuito: «Weather data provided by OpenWeather».
const fs = require('node:fs');
const path = require('node:path');

const API = 'https://api.openweathermap.org/data/2.5/weather';
const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_MS = 10 * 60 * 1000, DAILY_BUDGET = 300;
// Tras un fallo no se reintenta enseguida; con la clave rechazada se espera más (las claves
// nuevas de OpenWeather pueden tardar hasta un par de horas en activarse).
const RETRY_MS = 5 * 60 * 1000, REJECTED_MS = 30 * 60 * 1000, LIMITED_MS = 10 * 60 * 1000;
const HOME = 'https://openweathermap.org/';

// Código de condición de OpenWeather → icono de la barra.
// https://openweathermap.org/weather-conditions
function iconFor(id, night = false) {
  const code = Number(id);
  if (code >= 200 && code < 300) return 'storm';
  if (code === 511 || (code >= 600 && code < 700)) return 'snow';
  if (code >= 300 && code < 600) return 'rain';
  if (code >= 700 && code < 800) return 'fog';
  if (code === 800) return night ? 'moon' : 'sun';
  if (code === 801 || code === 802) return night ? 'partly-night' : 'partly';
  return 'cloud';
}
// Descripción en español que entrega la API (lang=es), con mayúscula inicial.
function describe(condition) {
  const text = String(condition?.description || '').trim();
  return text ? text[0].toLocaleUpperCase('es') + text.slice(1) : 'Clima';
}
function compass(degrees) {
  if (!Number.isFinite(degrees)) return '';
  return ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(((degrees % 360) + 360) % 360 / 45) % 8];
}
// Enlace de la atribución: la página de la ciudad en OpenWeather (solo su dominio).
function cityUrl(id) { return Number.isInteger(id) && id > 0 ? HOME + 'city/' + id : HOME; }
function safeUrl(value) {
  try { const url = new URL(String(value)); return url.protocol === 'https:' && /(^|\.)openweathermap\.org$/.test(url.hostname) ? url.href : HOME; }
  catch { return HOME; }
}

// Clave cifrada con safeStorage (DPAPI en Windows). `crypto` se inyecta para las pruebas.
class KeyStore {
  constructor({ file, crypto }) { Object.assign(this, { file, crypto }); }
  has() { try { return fs.statSync(this.file).size > 0; } catch { return false; } }
  get() { try { return this.crypto.decryptString(fs.readFileSync(this.file)).trim() || null; } catch { return null; } }
  set(key) {
    const value = String(key || '').trim();
    if (!/^[A-Za-z0-9]{16,64}$/.test(value)) throw new Error('La clave de OpenWeather no tiene un formato válido (32 letras y números).');
    if (!this.crypto.isEncryptionAvailable()) throw new Error('Windows no permite cifrar la clave en este equipo.');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, this.crypto.encryptString(value));
  }
  clear() { try { fs.rmSync(this.file, { force: true }); } catch {} }
}

class OpenWeatherClient {
  constructor({ fetch, keyStore, stateFile, now = () => Date.now(), budget = DAILY_BUDGET }) {
    Object.assign(this, { fetch, keyStore, stateFile, now, budget });
    this.state = this.load(); this.pausedUntil = 0;
  }
  get configured() { return this.keyStore.has(); }
  // Clave nueva: se vuelve a intentar de inmediato.
  resume() { this.pausedUntil = 0; }
  // ---- Estado en disco: consultas de las últimas 24 h y último clima ----
  load() {
    try {
      const value = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      return { calls: Array.isArray(value.calls) ? value.calls.filter(Number.isFinite) : [], last: value.last || null };
    } catch { return { calls: [], last: null }; }
  }
  save() {
    try { fs.mkdirSync(path.dirname(this.stateFile), { recursive: true }); fs.writeFileSync(this.stateFile, JSON.stringify(this.state)); } catch {}
  }
  prune() { const now = this.now(); this.state.calls = this.state.calls.filter(at => now - at < DAY_MS); }
  usage() { this.prune(); return { used: this.state.calls.length, budget: this.budget, refreshMinutes: CACHE_MS / 60000 }; }
  // Clima actual en las coordenadas de `place` ({ lat, lon, city }).
  async weather(place) {
    const now = this.now(), lat = Number(place.lat).toFixed(3), lon = Number(place.lon).toFixed(3), spot = lat + ',' + lon;
    const saved = this.state.last;
    if (saved && saved.spot === spot && now - saved.at < CACHE_MS) return this.result(saved, place);
    try {
      const data = await this.call(`${API}?lat=${lat}&lon=${lon}&units=metric&lang=es`);
      const condition = data.weather?.[0] || {};
      const night = String(condition.icon || '').endsWith('n');
      this.state.last = {
        spot, at: now, id: data.id, temperature: data.main?.temp, feelsLike: data.main?.feels_like, humidity: data.main?.humidity,
        wind: { speed: Number(data.wind?.speed ?? 0) * 3.6, deg: data.wind?.deg }, text: describe(condition), icon: iconFor(condition.id, night)
      };
      this.save();
      return this.result(this.state.last, place);
    } catch (error) {
      // Sin red o sin cupo: se muestra el último dato del mismo lugar mientras tenga menos de 1 hora.
      if (saved && saved.spot === spot && now - saved.at < 60 * 60 * 1000) return this.result(saved, place);
      throw error;
    }
  }
  result(saved, place) {
    return {
      ok: true, provider: 'OpenWeather', url: cityUrl(saved.id), temperature: Math.round(saved.temperature), feelsLike: Math.round(saved.feelsLike),
      humidity: saved.humidity, wind: { speed: Math.round(saved.wind?.speed ?? 0), direction: compass(saved.wind?.deg) },
      text: saved.text, icon: saved.icon, city: place.city, updatedAt: saved.at
    };
  }
  // Una consulta a la API (cuenta para el tope diario aunque falle).
  async call(url) {
    const key = this.keyStore.get();
    if (!key) throw Object.assign(new Error('Falta la clave de OpenWeather.'), { code: 'no-key' });
    if (this.usage().used >= this.budget) throw Object.assign(new Error('Se alcanzó el máximo de consultas diarias de este equipo.'), { code: 'budget' });
    if (this.now() < this.pausedUntil) throw Object.assign(new Error('OpenWeather en pausa tras un error.'), { code: 'paused' });
    this.state.calls.push(this.now()); this.save();
    try {
      const response = await this.fetch(url + '&appid=' + encodeURIComponent(key), { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (response.status === 401) throw Object.assign(new Error('OpenWeather rechazó la clave (si es nueva, puede tardar hasta 2 horas en activarse).'), { code: 'key' });
      if (response.status === 429) throw Object.assign(new Error('OpenWeather limitó las consultas de esta clave.'), { code: 'limited' });
      if (!response.ok) throw new Error('OpenWeather respondió ' + response.status);
      const body = await response.json();
      if (!body?.main || !Number.isFinite(body.main.temp)) throw new Error('Respuesta inválida de OpenWeather');
      return body;
    } catch (error) {
      this.pausedUntil = this.now() + (error.code === 'key' ? REJECTED_MS : error.code === 'limited' ? LIMITED_MS : RETRY_MS);
      throw error;
    }
  }
}

module.exports = { OpenWeatherClient, KeyStore, iconFor, describe, compass, cityUrl, safeUrl, CACHE_MS, DAILY_BUDGET };
