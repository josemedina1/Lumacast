// Actualización desde las Releases públicas de GitHub. Solo se acepta un instalador
// LumaCast-X.Y.Z-Instalador.exe publicado en el repositorio oficial, con SHA-256 conocido
// y CRC NSIS válido. La instalación es silenciosa, por usuario y sin permisos de administrador.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { verifyInstaller } = require('./installer-check');

const REPOSITORY = 'josemedina1/Lumacast';
const API = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const DOWNLOAD_PREFIX = `https://github.com/${REPOSITORY}/releases/download/`;
// Manifiesto publicado en cada Release. Es una descarga normal de github.com, sin el límite de
// 60 consultas por hora por IP de la API anónima (importante si muchos equipos comparten IP).
const MANIFEST = `https://github.com/${REPOSITORY}/releases/latest/download/latest.json`;
const MAX_BYTES = 400 * 1024 * 1024;

function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(value || '').trim());
  return match ? match.slice(1).map(Number) : null;
}
function compareVersions(a, b) {
  const left = parseVersion(a), right = parseVersion(b);
  if (!left || !right) throw new Error('Versión no válida.');
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  return 0;
}
// Lee latest.json. La URL del instalador nunca se toma del archivo: se arma con el repositorio oficial.
function pickManifest(manifest, currentVersion, { downloadPrefix = DOWNLOAD_PREFIX } = {}) {
  if (!manifest || typeof manifest !== 'object') throw new Error('Manifiesto de actualización no válido.');
  const version = parseVersion(manifest.version) ? String(manifest.version).replace(/^v/, '') : null;
  if (!version) throw new Error('Manifiesto de actualización no válido.');
  if (compareVersions(version, currentVersion) <= 0) return { available: false, current: currentVersion, latest: version };
  const name = `LumaCast-${version}-Instalador.exe`;
  if (manifest.name !== name) throw new Error('El manifiesto no corresponde al instalador de LumaCast.');
  if (!Number.isSafeInteger(manifest.size) || manifest.size <= 0 || manifest.size > MAX_BYTES) throw new Error('Tamaño de instalador no válido.');
  if (!/^[0-9a-f]{64}$/i.test(manifest.sha256 || '')) throw new Error('El manifiesto no incluye una suma SHA-256 válida.');
  return {
    available: true, current: currentVersion, latest: version, name,
    notes: typeof manifest.notes === 'string' ? manifest.notes.slice(0, 2000) : '',
    url: `${downloadPrefix}v${version}/${name}`, size: manifest.size,
    sha256: manifest.sha256.toUpperCase(), checksumUrl: null
  };
}
// Elige el instalador y su suma SHA-256 de una release de GitHub (respaldo vía API).
function pickRelease(release, currentVersion, { downloadPrefix = DOWNLOAD_PREFIX } = {}) {
  if (!release || release.draft || release.prerelease) return { available: false, current: currentVersion };
  const version = parseVersion(release.tag_name) ? release.tag_name.replace(/^v/, '') : null;
  if (!version || compareVersions(version, currentVersion) <= 0) return { available: false, current: currentVersion, latest: version };
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const name = `LumaCast-${version}-Instalador.exe`;
  const installer = assets.find(asset => asset?.name === name);
  if (!installer) throw new Error(`La versión ${version} no incluye el instalador ${name}.`);
  if (typeof installer.browser_download_url !== 'string' || !installer.browser_download_url.startsWith(downloadPrefix)) throw new Error('El instalador no proviene del repositorio oficial de LumaCast.');
  if (!Number.isSafeInteger(installer.size) || installer.size <= 0 || installer.size > MAX_BYTES) throw new Error('Tamaño de instalador no válido.');
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(installer.digest || '')?.[1];
  const checksum = assets.find(asset => asset?.name === name + '.sha256');
  if (!digest && (!checksum || typeof checksum.browser_download_url !== 'string' || !checksum.browser_download_url.startsWith(downloadPrefix))) {
    throw new Error('La versión publicada no incluye la suma SHA-256 del instalador.');
  }
  return {
    available: true, current: currentVersion, latest: version, name,
    notes: typeof release.body === 'string' ? release.body.slice(0, 2000) : '',
    url: installer.browser_download_url, size: installer.size,
    sha256: digest ? digest.toUpperCase() : null, checksumUrl: digest ? null : checksum.browser_download_url
  };
}

class Updater {
  constructor({ fetch, currentVersion, api = API, manifest = MANIFEST, downloadPrefix = DOWNLOAD_PREFIX, directory = path.join(os.tmpdir(), 'LumaCast-actualizacion'), dryRun = false }) {
    Object.assign(this, { fetch, currentVersion, api, manifest, downloadPrefix, directory, dryRun });
    this.pending = null; this.downloaded = null; this.busy = false;
  }
  async request(url) {
    const response = await this.fetch(url, { headers: { 'User-Agent': 'LumaCast-Actualizador', Accept: 'application/vnd.github+json' }, cache: 'no-store' });
    if (!response.ok) {
      if (response.status === 404) return null;
      throw new Error(`GitHub respondió ${response.status}. Vuelve a intentarlo más tarde.`);
    }
    return response;
  }
  async check() {
    // 1) latest.json de la última Release (sin límite de la API). 2) Respaldo: API de GitHub.
    let manifestError = null;
    if (this.manifest) {
      try {
        const response = await this.request(this.manifest);
        if (response) {
          const result = pickManifest(await response.json(), this.currentVersion, { downloadPrefix: this.downloadPrefix });
          this.pending = result.available ? result : null;
          return result;
        }
      } catch (error) { manifestError = error; }
    }
    let response;
    try { response = await this.request(this.api); }
    catch (error) {
      const detail = (manifestError || error).message || '';
      throw new Error('No se pudo consultar GitHub. Comprueba la conexión a Internet. ' + detail);
    }
    // Sin releases publicadas GitHub responde 404: no hay actualización.
    if (!response) { this.pending = null; return { available: false, current: this.currentVersion }; }
    const result = pickRelease(await response.json(), this.currentVersion, { downloadPrefix: this.downloadPrefix });
    this.pending = result.available ? result : null;
    return result;
  }
  async download(onProgress = () => {}) {
    const update = this.pending;
    if (!update) throw new Error('No hay una actualización pendiente.');
    if (this.busy) throw new Error('La actualización ya está en curso.');
    this.busy = true;
    const file = path.join(this.directory, update.name);
    const partial = file + '.part';
    try {
      fs.rmSync(this.directory, { recursive: true, force: true });
      fs.mkdirSync(this.directory, { recursive: true });
      let expected = update.sha256;
      if (!expected) {
        const text = await (await this.request(update.checksumUrl))?.text();
        expected = /\b([0-9a-f]{64})\b/i.exec(text || '')?.[1]?.toUpperCase();
        if (!expected) throw new Error('La suma SHA-256 publicada no es válida.');
      }
      const response = await this.request(update.url);
      if (!response?.body) throw new Error('No se pudo descargar el instalador.');
      const hash = createHash('sha256');
      const out = fs.openSync(partial, 'w');
      let received = 0, lastReport = 0;
      try {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (received > update.size || received > MAX_BYTES) throw new Error('El instalador descargado es más grande de lo esperado.');
          hash.update(value); fs.writeSync(out, value);
          const now = Date.now();
          if (now - lastReport > 150) { lastReport = now; onProgress({ received, total: update.size }); }
        }
      } finally { fs.closeSync(out); }
      onProgress({ received, total: update.size });
      if (received !== update.size) throw new Error('La descarga quedó incompleta. Vuelve a intentarlo.');
      if (hash.digest('hex').toUpperCase() !== expected) throw new Error('La suma SHA-256 no coincide: el instalador está dañado o fue alterado.');
      verifyInstaller(fs.readFileSync(partial));
      fs.renameSync(partial, file);
      this.downloaded = { ...update, file };
      return this.downloaded;
    } catch (error) {
      fs.rmSync(partial, { force: true });
      throw error;
    } finally { this.busy = false; }
  }
  // Ejecuta el instalador sin ventanas ni preguntas. --force-run vuelve a abrir LumaCast al terminar.
  install() {
    const update = this.downloaded;
    if (!update || !fs.existsSync(update.file)) throw new Error('El instalador no está disponible. Descárgalo de nuevo.');
    const args = ['/S', '--updated', '--force-run'];
    if (this.dryRun) return { file: update.file, args, dryRun: true };
    const child = spawn(update.file, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return { file: update.file, args };
  }
}

// Vigilante de actualizaciones: consulta latest.json cada 15 minutos (no tiene límite de la API) y
// además en cuanto hay señales de que conviene mirar (vuelve de suspensión, se desbloquea la
// sesión, se abre la ventana o aparece la barra flotante), sin repetir consultas muy seguidas.
class UpdateWatcher {
  constructor({ check, onResult = () => {}, interval = 15 * 60 * 1000, minGap = 15 * 1000, now = () => Date.now(), timers = { setTimeout, clearTimeout, setInterval, clearInterval } }) {
    Object.assign(this, { check, onResult, interval, minGap, now, timers });
    this.last = -Infinity; this.running = false; this.loop = null; this.retry = null;
  }
  start(delay = 0) {
    this.stop();
    this.retry = this.timers.setTimeout(() => this.poke('inicio', true), delay);
    this.loop = this.timers.setInterval(() => this.poke('intervalo', true), this.interval);
    return this;
  }
  stop() { this.timers.clearInterval(this.loop); this.timers.clearTimeout(this.retry); this.loop = this.retry = null; }
  // Devuelve true si lanzó una consulta.
  poke(reason = 'manual', force = false) {
    if (this.running || (!force && this.now() - this.last < this.minGap)) return false;
    this.running = true; this.last = this.now();
    Promise.resolve().then(() => this.check()).then(result => this.onResult(result, reason), () => {
      // Sin conexión: se reintenta pronto en vez de esperar a la siguiente vuelta.
      this.timers.clearTimeout(this.retry);
      this.retry = this.timers.setTimeout(() => this.poke('reintento', true), Math.min(this.interval, 20 * 1000));
    }).finally(() => { this.running = false; });
    return true;
  }
}

module.exports = { Updater, UpdateWatcher, pickManifest, pickRelease, compareVersions, parseVersion, REPOSITORY };
