// Internet y conexiones: test de velocidad (como Speedtest), proveedor y ubicación, y monitor de
// estabilidad del internet local y de la VPN. Corre en el proceso principal.
// - Velocidad: servidores públicos de Cloudflare (speed.cloudflare.com), sin clave ni registro.
// - Proveedor: ipapi.co (el mismo servicio que ubica el clima cuando Windows no da la ubicación).
// - Estabilidad: tiempo de conexión TCP cada 2 s (sin ping ICMP ni permisos de administrador).
const net = require('node:net');

const SPEED_HOST = 'https://speed.cloudflare.com';
const DOWNLOAD_CHUNK = 25e6, UPLOAD_CHUNK = 4e6;
const PHASE_SECONDS = { download: 8, upload: 7 };
const INTERNET_TARGET = { host: '1.1.1.1', port: 443, label: 'Internet' };

const mbps = (bytes, ms) => (ms > 0 ? (bytes * 8) / (ms / 1000) / 1e6 : 0);
const round = (value, digits = 1) => (Number.isFinite(value) ? Number(value.toFixed(digits)) : null);
function average(values) { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; }
// Variación (jitter): promedio de la diferencia entre mediciones seguidas.
function jitter(values) {
  if (values.length < 2) return values.length ? 0 : null;
  let sum = 0; for (let i = 1; i < values.length; i++) sum += Math.abs(values[i] - values[i - 1]);
  return sum / (values.length - 1);
}

class SpeedTest {
  constructor({ fetch, now = () => performance.now() }) { Object.assign(this, { fetch, now }); this.controller = null; }
  get running() { return !!this.controller; }
  cancel() { this.controller?.abort(); }
  async request(url, options = {}) {
    const response = await this.fetch(url, { cache: 'no-store', headers: { 'User-Agent': 'LumaCast' }, signal: this.controller.signal, ...options });
    if (!response.ok) throw new Error('El servidor de prueba respondió ' + response.status + '.');
    return response;
  }
  // Latencia: 10 consultas vacías seguidas (la primera abre la conexión y se descarta).
  async latency(onProgress) {
    const times = []; let colo = '';
    for (let i = 0; i < 11; i++) {
      const start = this.now();
      const response = await this.request(`${SPEED_HOST}/__down?bytes=0&r=${Math.random()}`);
      await response.arrayBuffer();
      if (i) times.push(this.now() - start);
      colo ||= String(response.headers.get('cf-ray') || '').split('-').pop() || '';
      onProgress({ phase: 'ping', value: round(Math.min(...(times.length ? times : [this.now() - start])), 0), progress: (i + 1) / 11 });
    }
    return { ping: round(Math.min(...times), 0), jitter: round(jitter(times), 0), colo };
  }
  // Bajada: 4 descargas en paralelo durante unos segundos; se mide lo recibido.
  async download(onProgress) {
    const seconds = PHASE_SECONDS.download, started = this.now(); let bytes = 0, done = false;
    const stream = async () => {
      while (!done) {
        const response = await this.request(`${SPEED_HOST}/__down?bytes=${DOWNLOAD_CHUNK}&r=${Math.random()}`);
        const reader = response.body.getReader();
        for (;;) {
          const { value, done: end } = await reader.read();
          if (end) break;
          bytes += value.byteLength;
          if (done || this.now() - started > seconds * 1000) { done = true; await reader.cancel().catch(() => {}); break; }
        }
      }
    };
    const ticker = setInterval(() => onProgress({ phase: 'download', value: round(mbps(bytes, this.now() - started)), progress: Math.min(1, (this.now() - started) / (seconds * 1000)) }), 200);
    try { await Promise.all([stream(), stream(), stream(), stream()]); } finally { clearInterval(ticker); }
    return round(mbps(bytes, this.now() - started));
  }
  // Subida: envíos de 4 MB en paralelo durante unos segundos.
  async upload(onProgress) {
    const seconds = PHASE_SECONDS.upload, started = this.now(), body = new Uint8Array(UPLOAD_CHUNK); let bytes = 0;
    const stream = async () => {
      while (this.now() - started < seconds * 1000) {
        const response = await this.request(`${SPEED_HOST}/__up?r=${Math.random()}`, { method: 'POST', body, headers: { 'User-Agent': 'LumaCast', 'Content-Type': 'application/octet-stream' } });
        await response.arrayBuffer(); bytes += UPLOAD_CHUNK;
      }
    };
    const ticker = setInterval(() => onProgress({ phase: 'upload', value: round(mbps(bytes, this.now() - started)), progress: Math.min(1, (this.now() - started) / (seconds * 1000)) }), 250);
    try { await Promise.all([stream(), stream(), stream()]); } finally { clearInterval(ticker); }
    return round(mbps(bytes, this.now() - started));
  }
  async run(onProgress = () => {}) {
    if (this.controller) throw new Error('Ya hay un test en curso.');
    this.controller = new AbortController();
    try {
      const latency = await this.latency(onProgress);
      const download = await this.download(onProgress);
      onProgress({ phase: 'download', value: download, progress: 1 });
      const upload = await this.upload(onProgress);
      onProgress({ phase: 'upload', value: upload, progress: 1 });
      return { ...latency, download, upload, server: latency.colo ? 'Cloudflare · ' + latency.colo : 'Cloudflare', at: Date.now() };
    } catch (error) {
      if (this.controller?.signal.aborted) throw new Error('Test detenido.');
      throw new Error('No se pudo completar el test: revisa la conexión a internet.');
    } finally { this.controller = null; }
  }
}

// Calidad según el plan contratado (si se conoce): bajada respecto al plan, latencia y variación.
// plan: { mbps, kind: 'hogar' | 'empresa' }. Sin plan: umbrales generales.
function rateSpeed(result, plan = null) {
  if (!result || !Number.isFinite(result.download)) return null;
  const order = ['mala', 'media', 'buena'];
  let level, reason;
  const planMbps = Number(plan?.mbps) > 0 ? Number(plan.mbps) : 0;
  if (planMbps) {
    const ratio = result.download / planMbps;
    level = ratio >= 0.7 ? 'buena' : ratio >= 0.4 ? 'media' : 'mala';
    reason = `Bajada al ${Math.round(Math.min(ratio, 9.99) * 100)}% del plan de ${planMbps} Mb`;
    // Los planes de empresa suelen ser simétricos: la subida también cuenta.
    if (plan.kind === 'empresa' && Number.isFinite(result.upload)) {
      const up = result.upload / planMbps, upLevel = up >= 0.6 ? 'buena' : up >= 0.3 ? 'media' : 'mala';
      if (order.indexOf(upLevel) < order.indexOf(level)) { level = upLevel; reason += `; subida al ${Math.round(up * 100)}%`; }
    }
  } else {
    level = result.download >= 50 ? 'buena' : result.download >= 15 ? 'media' : 'mala';
    reason = 'Sin plan indicado: se compara con valores generales';
  }
  if ((result.ping > 150 || result.jitter > 50) && level === 'buena') { level = 'media'; reason += '; latencia alta'; }
  if (result.ping > 400) { level = 'mala'; reason += '; latencia muy alta'; }
  return { level, reason };
}

// Estabilidad de una serie de muestras { ms | null (sin respuesta) }.
function rateStability(samples) {
  const answered = samples.filter(sample => Number.isFinite(sample.ms)).map(sample => sample.ms);
  const lost = samples.length - answered.length;
  // Corte: 2 o más muestras seguidas sin respuesta.
  let cuts = 0, run = 0;
  for (const sample of samples) { if (Number.isFinite(sample.ms)) { if (run >= 2) cuts++; run = 0; } else run++; }
  if (run >= 2) cuts++;
  const stats = { count: samples.length, average: round(average(answered), 0), jitter: round(jitter(answered), 0), loss: samples.length ? round((lost / samples.length) * 100, 1) : 0, cuts };
  let level = 'estable';
  if (samples.length < 3) level = 'midiendo';
  else if (cuts || stats.loss >= 5) level = 'inestable';
  else if (stats.loss > 0 || stats.jitter > 30 || stats.average > 150) level = 'variable';
  return { ...stats, level };
}

// Tiempo hasta abrir una conexión TCP (como un ping, pero sin permisos especiales).
function tcpLatency({ host, port }, timeout = 2000) {
  return new Promise(resolve => {
    const start = performance.now();
    const socket = net.connect({ host, port });
    const finish = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(timeout, () => finish(null));
    socket.once('connect', () => finish(Math.max(1, Math.round(performance.now() - start))));
    socket.once('error', () => finish(null));
  });
}

class StabilityMonitor {
  // targets(): lista de destinos a medir ({ id, host, port, label }); se consulta en cada ronda.
  constructor({ targets, onSample, interval = 2000, keep = 150, probe = tcpLatency }) {
    Object.assign(this, { targets, onSample, interval, keep, probe });
    this.series = new Map(); this.timer = null;
  }
  get running() { return !!this.timer; }
  start() { if (this.timer) return; void this.tick(); this.timer = setInterval(() => { void this.tick(); }, this.interval); }
  stop() { clearInterval(this.timer); this.timer = null; }
  async tick() {
    const targets = this.targets();
    await Promise.all(targets.map(async target => {
      const ms = await this.probe(target);
      const list = this.series.get(target.id) || [];
      list.push({ at: Date.now(), ms }); if (list.length > this.keep) list.splice(0, list.length - this.keep);
      this.series.set(target.id, list);
    }));
    for (const id of [...this.series.keys()]) if (!targets.some(target => target.id === id)) this.series.delete(id);
    this.onSample(this.snapshot());
  }
  snapshot() {
    return this.targets().map(target => {
      const samples = this.series.get(target.id) || [];
      return { id: target.id, label: target.label, samples: samples.slice(-90), ...rateStability(samples.slice(-90)) };
    });
  }
}

module.exports = { SpeedTest, StabilityMonitor, rateSpeed, rateStability, jitter, mbps, tcpLatency, INTERNET_TARGET };
