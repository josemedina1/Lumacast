// Internet y conexiones: test de velocidad (como Speedtest), proveedor y ubicación, y monitor de
// estabilidad del internet local y de la VPN. Corre en el proceso principal.
// - Velocidad: servidores públicos de prueba en Santiago (DataPacket y Cloudflare), sin clave ni registro.
// - Proveedor: ipapi.co (el mismo servicio que ubica el clima cuando Windows no da la ubicación).
// - Estabilidad: tiempo de conexión TCP cada 2 s (sin ping ICMP ni permisos de administrador).
const net = require('node:net');

const dns = require('node:dns/promises'), https = require('node:https'), tls = require('node:tls');
// Dos servidores en Santiago (los dos publican estas pruebas para cualquiera). Se usan a la vez: si uno está lento o
// limita a la IP de la oficina, el otro sigue. Cloudflare rechaza pedidos de 100 MB o más.
const SERVERS = {
  datapacket: { host: 'scl.download.datapacket.com', name: 'DataPacket', path: () => '/1000mb.bin' },
  cloudflare: { host: 'speed.cloudflare.com', name: 'Cloudflare', path: () => '/__down?bytes=50000000&r=' + Math.random() }
};
const DOWNLOAD_PLAN = ['datapacket', 'cloudflare', 'datapacket', 'datapacket', 'cloudflare', 'datapacket', 'datapacket', 'cloudflare'];
const UPLOAD_STREAMS = 6, UPLOAD_SIZE = 25e6, UPLOAD_PIECE = Buffer.alloc(65536);
const PHASE_SECONDS = { download: 10, upload: 9 }, WARM_UP = 3, TICK = 250;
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

// Velocidad sostenida, como la calcula Speedtest: se descarta el arranque (la conexión todavía acelera) y, del resto,
// el 25% de tramos más lentos y el 10% más rápidos. marks: [ms desde el inicio, bytes acumulados].
function sustained(marks, warmUp = WARM_UP * 1000) {
  const speeds = []; for (let i = 1; i < marks.length; i++) if (marks[i - 1][0] >= warmUp) speeds.push(mbps(marks[i][1] - marks[i - 1][1], marks[i][0] - marks[i - 1][0]));
  if (speeds.length < 4) return null;
  speeds.sort((x, y) => x - y); return average(speeds.slice(Math.floor(speeds.length * 0.25), speeds.length - Math.floor(speeds.length * 0.1)));
}
const middle = values => { const list = [...values].sort((x, y) => x - y); return list.length ? list[Math.floor((list.length - 1) / 2)] : null; };
// Certificados de Windows además de los propios: en redes que revisan el tráfico, sin ellos no conecta.
let authorities; function trusted() { if (authorities === undefined) { try { authorities = [...tls.getCACertificates('default'), ...tls.getCACertificates('system')]; } catch { authorities = null; } } return authorities ? { ca: authorities } : {}; }

class SpeedTest {
  // fetch: el de Electron, para equipos que salen a internet por un proxy. request y connect se cambian en las pruebas.
  constructor({ fetch, request = https.request, connect = tcpLatency, resolve = host => dns.lookup(host).then(found => found.address), seconds = PHASE_SECONDS, warmUp = WARM_UP } = {}) { Object.assign(this, { fetch, open: request, connect, resolve, seconds, warmUp }); this.controller = null; }
  get running() { return !!this.controller; }
  cancel() { this.controller?.abort(); }
  // Ping: tiempo de abrir una conexión con el servidor (la ida y vuelta real, sin lo que el servidor tarda en responder).
  async latency(onProgress) {
    const times = { datapacket: [], cloudflare: [] }, keys = Object.keys(times);
    // La peor muestra se descarta en la variación: un solo paquete perdido la dispararía. El nombre se busca una sola vez: si no, cada muestra sumaría esa espera.
    const hosts = Object.fromEntries(await Promise.all(keys.map(async key => [key, await this.resolve(SERVERS[key].host).catch(() => SERVERS[key].host)])));
    for (let i = 0; i < 12; i++) {
      this.controller.signal.throwIfAborted();
      for (const key of keys) { const ms = await this.connect({ host: hosts[key], port: 443 }, 1500); if (i && Number.isFinite(ms)) times[key].push(ms); }
      const best = Math.min(...keys.map(key => middle(times[key]) ?? Infinity)); onProgress({ phase: 'ping', value: Number.isFinite(best) ? best : null, progress: (i + 1) / 12 });
      if (i === 2 && keys.every(key => !times[key].length)) break;
    }
    const key = keys.filter(item => times[item].length).sort((x, y) => middle(times[x]) - middle(times[y]))[0];
    return key ? { ping: round(middle(times[key]), 0), jitter: round(jitter(times[key].toSpliced(times[key].indexOf(Math.max(...times[key])), 1)), 0) } : { ping: null, jitter: null };
  }
  // Abre conexiones separadas, cuenta los bytes de todas y termina a la hora, sin esperar pedidos a medias.
  async phase(name, streams, onProgress) {
    const seconds = this.seconds[name], stop = new AbortController(), signal = AbortSignal.any([stop.signal, this.controller.signal]), marks = [[0, 0]], start = performance.now(), work = { bytes: 0, signal, used: new Set() };
    let timer; const clock = new Promise(resolve => {
      timer = setInterval(() => {
        const ms = performance.now() - start; marks.push([ms, work.bytes]);
        const from = marks.findLast(mark => mark[0] <= ms - 1000) || marks[0]; onProgress({ phase: name, value: round(mbps(work.bytes - from[1], ms - from[0])), progress: Math.min(1, ms / (seconds * 1000)) });
        if (ms >= seconds * 1000) resolve();
      }, TICK);
    });
    try { await Promise.race([clock, Promise.all(streams.map(stream => stream(work)))]); } finally { clearInterval(timer); stop.abort(); }
    this.controller.signal.throwIfAborted(); return { value: round(sustained(marks, this.warmUp * 1000)), used: work.used };
  }
  // Un pedido por su propia conexión. Devuelve el estado HTTP; onBytes cuenta lo que de verdad llega o sale.
  transfer(server, path, { signal, onBytes, size = 0 }) {
    return new Promise((resolve, reject) => {
      const request = this.open({ host: server.host, path, method: size ? 'POST' : 'GET', agent: false, signal, ...trusted(), headers: { 'User-Agent': 'LumaCast', 'Cache-Control': 'no-store', ...(size ? { 'Content-Type': 'application/octet-stream', 'Content-Length': size } : {}) } });
      request.setTimeout(6000, () => request.destroy(new Error('sin respuesta'))); request.on('error', reject);
      request.on('response', response => { if (response.statusCode !== 200) { resolve(response.statusCode); request.destroy(); return; } if (!size) response.on('data', data => onBytes(data.length)); else response.resume(); response.on('error', reject); response.on('end', () => resolve(200)); response.on('close', () => resolve(200)); });
      if (!size) return request.end();
      let left = size; const push = () => { if (request.destroyed) return; if (!left) return request.end(); const piece = UPLOAD_PIECE.subarray(0, Math.min(left, UPLOAD_PIECE.length)); left -= piece.length; request.write(piece, error => { if (error) return; onBytes(piece.length); push(); }); };
      push(); push(); push(); push();
    });
  }
  async download(onProgress) {
    const blocked = new Set(), stream = key => async work => {
      for (let failures = 0; !work.signal.aborted && failures < 6;) {
        const current = blocked.has(key) ? Object.keys(SERVERS).find(item => !blocked.has(item)) : key; if (!current) return; const server = SERVERS[current];
        const status = await this.transfer(server, server.path(), { signal: work.signal, onBytes: count => { work.bytes += count; work.used.add(server.name); } }).catch(() => 0);
        if (status !== 200) { failures++; if (status || failures > 1) blocked.add(current); }
      }
    };
    return this.phase('download', DOWNLOAD_PLAN.map(stream), onProgress);
  }
  async upload(onProgress) {
    const server = SERVERS.cloudflare, stream = async work => {
      for (let failures = 0; !work.signal.aborted && failures < 2;) { const status = await this.transfer(server, '/__up?r=' + Math.random(), { signal: work.signal, size: UPLOAD_SIZE, onBytes: count => { work.bytes += count; } }).catch(() => 0); if (status === 429 || status === 403) return; if (status !== 200) failures++; }
    };
    return this.phase('upload', Array(UPLOAD_STREAMS).fill(stream), onProgress);
  }
  // Con proxy no hay conexión directa: se mide a través de Electron, que sí lo usa.
  async throughProxy(onProgress) {
    const stream = async work => { while (!work.signal.aborted) { const response = await this.fetch('https://' + SERVERS.cloudflare.host + SERVERS.cloudflare.path(), { cache: 'no-store', signal: work.signal }); if (!response.ok) return; const reader = response.body.getReader(); for (;;) { const { value, done } = await reader.read(); if (done) break; work.bytes += value.byteLength; work.used.add('Cloudflare'); } } };
    return this.phase('download', Array(6).fill(work => stream(work).catch(() => {})), onProgress);
  }
  async run(onProgress = () => {}) {
    if (this.controller) throw new Error('Ya hay un test en curso.');
    this.controller = new AbortController();
    try {
      const latency = await this.latency(onProgress);
      let download = await this.download(onProgress); if (download.value === null && this.fetch) download = await this.throughProxy(onProgress);
      if (download.value === null) throw new Error('sin datos');
      onProgress({ phase: 'download', value: download.value, progress: 1 });
      const upload = await this.upload(onProgress); if (upload.value !== null) onProgress({ phase: 'upload', value: upload.value, progress: 1 });
      return { ...latency, download: download.value, upload: upload.value, server: [...download.used].sort().join(' + ') + ' · Santiago', at: Date.now() };
    } catch {
      if (this.controller?.signal.aborted) throw new Error('Test detenido.');
      throw new Error('No se pudo completar el test: los servidores de prueba no respondieron. Revisa la conexión o inténtalo en unos minutos.');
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

module.exports = { SpeedTest, sustained, StabilityMonitor, rateSpeed, rateStability, jitter, mbps, tcpLatency, INTERNET_TARGET };
