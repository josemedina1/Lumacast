// Datos en vivo de la barra flotante: red (latencia y velocidad) y clima por ubicación.
const { spawn } = require('node:child_process');
const path = require('node:path');
const helperHost = require('./helper-host');

const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
function nativeScript(name) { return path.join(__dirname, 'native', name).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'); }
// Igual que el catálogo de ventanas: un bloque de comandos no depende de la directiva de ejecución.
function scriptArgs(file) { return ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', "& ([ScriptBlock]::Create([System.IO.File]::ReadAllText('" + file.replace(/'/g, "''") + "')))"]; }

// Convierte dos muestras de bytes acumulados en MB/s de bajada y subida.
function networkRate(previous, sample) {
  if (!previous || !sample || sample.at <= previous.at || sample.rx < previous.rx || sample.tx < previous.tx) return { down: 0, up: 0 };
  const seconds = (sample.at - previous.at) / 1000;
  return { down: (sample.rx - previous.rx) / seconds / 1e6, up: (sample.tx - previous.tx) / seconds / 1e6 };
}

// Red de la barra flotante y de «Internet y conexiones», desde el ayudante compartido (helper-host.js).
class NetworkMonitor {
  constructor(onUpdate, host = helperHost.shared) { this.onUpdate = onUpdate; this.host = host; this.active = false; this.previous = null; this.target = ''; }
  start(target = '') {
    if (process.platform !== 'win32') return;
    if (this.active && target === this.target) return;
    this.target = target; this.active = true; this.previous = null;
    this.host.startNetwork(target, sample => {
      const rate = networkRate(this.previous, sample); this.previous = sample;
      this.onUpdate({ kind: sample.kind, ssid: sample.ssid, signal: sample.signal, ping: sample.ping, via: sample.via, down: rate.down, up: rate.up });
    });
  }
  stop() { if (!this.active) return; this.active = false; this.previous = null; this.host.stopNetwork(); }
}

// Códigos WMO de Open-Meteo → texto e ícono.
function describeWeather(code, isDay = true) {
  const table = [
    [[0], 'Despejado', isDay ? 'sun' : 'moon'], [[1], 'Mayormente despejado', isDay ? 'sun' : 'moon'],
    [[2], 'Parcialmente nublado', isDay ? 'partly' : 'partly-night'], [[3], 'Nublado', 'cloud'],
    [[45, 48], 'Niebla', 'fog'], [[51, 53, 55, 56, 57], 'Llovizna', 'rain'], [[61, 63, 65, 66, 67, 80, 81, 82], 'Lluvia', 'rain'],
    [[71, 73, 75, 77, 85, 86], 'Nieve', 'snow'], [[95, 96, 99], 'Tormenta', 'storm']
  ];
  const match = table.find(([codes]) => codes.includes(Number(code)));
  return match ? { text: match[1], icon: match[2] } : { text: 'Clima', icon: 'cloud' };
}

// Nombre del lugar a partir de la geocodificación inversa de BigDataCloud: la comuna (o municipio),
// que es la división administrativa de nivel 7-8; si no viene, la localidad o la ciudad.
// Dirección del viento en grados a punto cardinal (N, NE, E…).
function compass(degrees) {
  if (!Number.isFinite(degrees)) return '';
  return ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(((degrees % 360) + 360) % 360 / 45) % 8];
}
function placeName(reverse) {
  const admin = (reverse?.localityInfo?.administrative || []).filter(item => item?.name && Number.isFinite(item.adminLevel) && item.adminLevel >= 7 && item.adminLevel <= 8);
  admin.sort((a, b) => b.adminLevel - a.adminLevel);
  return admin[0]?.name || reverse?.locality || reverse?.city || reverse?.principalSubdivision || '';
}

class WeatherService {
  // provider: cliente de OpenWeather (src/openweather.js). Si tiene clave se usa primero; si no
  // hay clave, se agotó el tope diario o falla, se usa Open-Meteo.
  // El clima de la barra sigue siempre la ubicación real del equipo y se renueva solo. Buscar otro
  // lugar (lookup) es solo una consulta: no fija nada. manual queda para compatibilidad (pruebas).
  constructor({ fetch, onUpdate, locate = WeatherService.windowsLocation, provider = null, manual = null }) {
    Object.assign(this, { fetch, onUpdate, locate, provider, manual: validPlace(manual) });
    this.providerError = '';
    this.place = null; this.placeAt = 0; this.timer = null; this.last = null;
  }
  static windowsLocation() {
    if (process.platform !== 'win32') return Promise.resolve(null);
    return new Promise(resolve => {
      const child = spawn(powershell(), scriptArgs(nativeScript('location.ps1')), { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      helperHost.lowPriority(child);
      let output = ''; const timer = setTimeout(() => { child.kill(); resolve(null); }, 16000);
      child.stdout.setEncoding('utf8'); child.stdout.on('data', chunk => { output += chunk; });
      child.on('error', () => { clearTimeout(timer); resolve(null); });
      child.on('exit', () => {
        clearTimeout(timer);
        try { const value = JSON.parse(output.trim().split('\n').pop()); resolve(Number.isFinite(value.lat) && Number.isFinite(value.lon) ? { lat: value.lat, lon: value.lon, source: 'gps' } : { error: value.error }); }
        catch { resolve(null); }
      });
    });
  }
  async json(url) {
    const response = await this.fetch(url, { headers: { 'User-Agent': 'LumaCast' }, cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }
  // 1) Ubicación de Windows (GPS/Wi-Fi). 2) Si está desactivada, ubicación aproximada por la red.
  async resolvePlace() {
    if (this.manual) return { lat: this.manual.lat, lon: this.manual.lon, city: this.manual.name, country: this.manual.country, source: 'manual' };
    return this.autoPlace();
  }
  // Ubicación real del equipo (sin el lugar elegido a mano): también la usa «Internet y conexiones».
  async autoPlace() {
    if (this.place && Date.now() - this.placeAt < WeatherService.PLACE_TTL) return this.place;
    let place = await this.locate().catch(() => null);
    let denied = place?.error === 'denied';
    if (!place || place.error) {
      const ip = await this.json('https://ipapi.co/json/').catch(() => null);
      place = ip && Number.isFinite(ip.latitude) ? { lat: ip.latitude, lon: ip.longitude, city: ip.city || '', source: 'network' } : null;
    }
    // Comuna exacta desde las coordenadas (también con la ubicación aproximada por red, que solo trae la ciudad).
    if (place) {
      const reverse = await this.json(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${place.lat}&longitude=${place.lon}&localityLanguage=es`).catch(() => null);
      place.city = placeName(reverse) || place.city || '';
      place.country = reverse?.countryName || place.country || '';
    }
    if (place) { place.denied = denied; this.place = place; this.placeAt = Date.now(); }
    return place;
  }
  async openMeteo(place) {
    const data = await this.json(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat.toFixed(3)}&longitude=${place.lon.toFixed(3)}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,uv_index,weather_code,is_day&timezone=auto`);
    const current = data.current || {};
    const { text, icon } = describeWeather(current.weather_code, current.is_day !== 0);
    return {
      ok: true, provider: 'Open-Meteo', url: 'https://open-meteo.com/',
      temperature: Math.round(current.temperature_2m), feelsLike: Math.round(current.apparent_temperature),
      humidity: current.relative_humidity_2m, wind: { speed: Math.round(current.wind_speed_10m ?? 0), direction: compass(current.wind_direction_10m) },
      uv: current.uv_index, text, icon, city: place.city, updatedAt: Date.now()
    };
  }
  async refresh() {
    try {
      const place = await this.resolvePlace();
      if (!place) throw new Error('Sin ubicación');
      let result = null, note = '';
      if (this.provider?.configured) {
        try { result = await this.provider.weather(place); this.providerError = ''; }
        catch (error) { note = error.code === 'budget' ? 'OpenWeather: consultas de hoy agotadas' : error.code === 'key' ? 'OpenWeather rechazó la clave' : 'OpenWeather no disponible'; this.providerError = error.message; }
      }
      if (!result) result = await this.openMeteo(place);
      this.last = { ...result, city: place.source === 'manual' ? place.city : (result.city || place.city), country: place.country || '', source: place.source, note, updatedAt: result.updatedAt || Date.now() };
    } catch { this.last = { ok: false, text: 'Clima no disponible', icon: 'cloud', city: 'Sin conexión o ubicación' }; }
    this.onUpdate(this.last);
    return this.last;
  }
  // Busca comunas, ciudades o países (geocodificación de Open-Meteo, sin clave).
  async searchPlaces(query) {
    const text = String(query || '').trim().slice(0, 80);
    if (text.length < 2) return [];
    const data = await this.json('https://geocoding-api.open-meteo.com/v1/search?count=8&language=es&format=json&name=' + encodeURIComponent(text));
    return (data.results || []).map(item => validPlace({ name: item.name, region: item.admin1 || '', country: item.country || '', lat: item.latitude, lon: item.longitude })).filter(Boolean);
  }
  // Lugar elegido (o null para volver a la ubicación automática): se consulta de nuevo enseguida.
  // Clima de un lugar buscado, sin cambiar el de la barra ni la ubicación automática.
  async lookup(place) {
    const target = validPlace(place);
    if (!target) throw new Error('Lugar no válido');
    const spot = { lat: target.lat, lon: target.lon, city: target.name, country: target.country, source: 'search' };
    let result = null;
    if (this.provider?.configured) result = await this.provider.weather(spot).catch(() => null);
    if (!result) result = await this.openMeteo(spot);
    return { ...result, city: target.name, region: target.region, country: target.country, source: 'search' };
  }
  // Cambió la red, se reanudó o desbloqueó el equipo: la ubicación puede ser otra; se vuelve a ubicar.
  relocate() { this.place = null; if (this.timer) void this.refresh(); }
  async setManual(place) { this.manual = validPlace(place); this.place = null; return this.refresh(); }
  // Clima al abrir la ventana del clima: el último si es reciente; si no, uno nuevo.
  async current() { return this.last?.ok && Date.now() - (this.last.updatedAt || 0) < 10 * 60 * 1000 ? this.last : this.refresh(); }
  // Clave guardada o quitada: se consulta de nuevo enseguida.
  async reload() { this.providerError = ''; this.provider?.resume(); return this.refresh(); }
  static PLACE_TTL = 10 * 60 * 1000;
  start() { if (this.timer) { if (this.last) this.onUpdate(this.last); return; } void this.refresh(); this.timer = setInterval(() => { void this.refresh(); }, 5 * 60 * 1000); }
  stop() { clearInterval(this.timer); this.timer = null; }
}

function validPlace(place) {
  if (!place || !Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lon))) return null;
  const text = value => String(value || '').slice(0, 80);
  return { name: text(place.name), region: text(place.region), country: text(place.country), lat: Number(place.lat), lon: Number(place.lon) };
}

module.exports = { NetworkMonitor, WeatherService, validPlace, networkRate, describeWeather, placeName, compass };
