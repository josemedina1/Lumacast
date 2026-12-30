const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Updater, pickRelease, compareVersions } = require('../src/updater');

const PREFIX = 'https://github.com/josemedina1/Lumacast/releases/download/';
function release(version, extra = {}) {
  return { tag_name: 'v' + version, draft: false, prerelease: false, body: 'Notas', assets: [{ name: `LumaCast-${version}-Instalador.exe`, browser_download_url: `${PREFIX}v${version}/LumaCast-${version}-Instalador.exe`, size: 10, digest: 'sha256:' + 'a'.repeat(64) }], ...extra };
}

test('compara versiones semánticas', () => {
  assert.equal(compareVersions('0.14.0', '0.13.9'), 1);
  assert.equal(compareVersions('v0.13.1', '0.13.1'), 0);
  assert.equal(compareVersions('0.9.0', '0.10.0'), -1);
  assert.throws(() => compareVersions('latest', '0.1.0'));
});

test('solo ofrece versiones más nuevas, publicadas y del repositorio oficial', () => {
  assert.equal(pickRelease(release('0.14.0'), '0.14.0').available, false);
  assert.equal(pickRelease(release('0.13.0'), '0.14.0').available, false);
  assert.equal(pickRelease({ ...release('0.15.0'), prerelease: true }, '0.14.0').available, false);
  assert.equal(pickRelease({ ...release('0.15.0'), draft: true }, '0.14.0').available, false);
  const ok = pickRelease(release('0.15.0'), '0.14.0');
  assert.equal(ok.available, true); assert.equal(ok.latest, '0.15.0'); assert.equal(ok.sha256, 'A'.repeat(64));
  const foreign = release('0.15.0'); foreign.assets[0].browser_download_url = 'https://example.com/LumaCast-0.15.0-Instalador.exe';
  assert.throws(() => pickRelease(foreign, '0.14.0'), /repositorio oficial/);
  const noHash = release('0.15.0'); delete noHash.assets[0].digest;
  assert.throws(() => pickRelease(noHash, '0.14.0'), /SHA-256/);
  noHash.assets.push({ name: 'LumaCast-0.15.0-Instalador.exe.sha256', browser_download_url: PREFIX + 'v0.15.0/LumaCast-0.15.0-Instalador.exe.sha256' });
  assert.equal(pickRelease(noHash, '0.14.0').checksumUrl.endsWith('.sha256'), true);
  assert.throws(() => pickRelease({ ...release('0.15.0'), assets: [] }, '0.14.0'), /no incluye el instalador/);
});

function fakeFetch(routes) {
  return async url => {
    const body = routes[url];
    if (body === undefined) return { ok: false, status: 404 };
    const bytes = typeof body === 'string' ? Buffer.from(body) : body;
    return { ok: true, status: 200, json: async () => JSON.parse(bytes.toString()), text: async () => bytes.toString(), body: new Blob([bytes]).stream() };
  };
}

test('sin releases publicadas no hay actualización', async () => {
  const updater = new Updater({ fetch: fakeFetch({}), currentVersion: '0.14.0', api: 'https://api/latest' });
  assert.deepEqual(await updater.check(), { available: false, current: '0.14.0' });
});

test('descarga, verifica SHA-256 e instala en modo silencioso', async t => {
  const installer = path.resolve(__dirname, '..', 'dist', 'LumaCast-0.13.1-Instalador.exe');
  if (!fs.existsSync(installer)) return t.skip('Requiere un instalador generado en dist/.');
  const bytes = fs.readFileSync(installer);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-updater-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const data = release('0.15.0'); data.assets[0].size = bytes.length; data.assets[0].digest = 'sha256:' + sha;
  const routes = { 'https://api/latest': JSON.stringify(data), [data.assets[0].browser_download_url]: bytes };
  const updater = new Updater({ fetch: fakeFetch(routes), currentVersion: '0.14.0', api: 'https://api/latest', directory, dryRun: true });
  assert.equal((await updater.check()).available, true);
  const progress = [];
  const result = await updater.download(item => progress.push(item));
  assert.equal(fs.statSync(result.file).size, bytes.length);
  assert.equal(progress.at(-1).received, bytes.length);
  assert.deepEqual(updater.install().args, ['/S', '--updated', '--force-run']);

  // Un archivo alterado se rechaza y no queda en disco.
  const tampered = Buffer.from(bytes); tampered[tampered.length - 100] ^= 1;
  routes[data.assets[0].browser_download_url] = tampered;
  await updater.check();
  await assert.rejects(updater.download(), /SHA-256 no coincide/);
  assert.equal(fs.readdirSync(directory).length, 0);
});

test('latest.json: valida versión, nombre, tamaño y SHA-256, y arma la URL oficial', () => {
  const { pickManifest } = require('../src/updater');
  const base = { version: '0.15.0', name: 'LumaCast-0.15.0-Instalador.exe', size: 10, sha256: 'b'.repeat(64), notes: 'Notas' };
  assert.equal(pickManifest({ ...base, version: '0.14.0' }, '0.14.0').available, false);
  const ok = pickManifest(base, '0.14.0');
  assert.equal(ok.available, true);
  assert.equal(ok.url, PREFIX + 'v0.15.0/LumaCast-0.15.0-Instalador.exe');
  assert.equal(ok.sha256, 'B'.repeat(64));
  // Una URL dentro del manifiesto se ignora: siempre se usa el repositorio oficial.
  assert.equal(pickManifest({ ...base, url: 'https://example.com/malo.exe' }, '0.14.0').url.startsWith(PREFIX), true);
  assert.throws(() => pickManifest({ ...base, name: 'otro.exe' }, '0.14.0'), /no corresponde/);
  assert.throws(() => pickManifest({ ...base, sha256: 'xyz' }, '0.14.0'), /SHA-256/);
  assert.throws(() => pickManifest({ ...base, size: 0 }, '0.14.0'), /Tamaño/);
});

test('usa latest.json si existe y la API de GitHub como respaldo', async () => {
  const manifest = { version: '0.15.0', name: 'LumaCast-0.15.0-Instalador.exe', size: 10, sha256: 'c'.repeat(64) };
  const calls = [];
  const tracked = routes => async url => { calls.push(url); return fakeFetch(routes)(url); };
  const viaManifest = new Updater({ fetch: tracked({ 'https://m/latest.json': JSON.stringify(manifest) }), currentVersion: '0.14.0', api: 'https://api/latest', manifest: 'https://m/latest.json' });
  assert.equal((await viaManifest.check()).latest, '0.15.0');
  assert.deepEqual(calls, ['https://m/latest.json'], 'No debe gastar consultas de la API si hay manifiesto');
  calls.length = 0;
  const viaApi = new Updater({ fetch: tracked({ 'https://api/latest': JSON.stringify(release('0.15.0')) }), currentVersion: '0.14.0', api: 'https://api/latest', manifest: 'https://m/latest.json' });
  assert.equal((await viaApi.check()).latest, '0.15.0');
  assert.deepEqual(calls, ['https://m/latest.json', 'https://api/latest']);
});

const { UpdateWatcher } = require('../src/updater');
function fakeTimers() {
  const list = [];
  return { list, setTimeout: (fn, ms) => { const t = { fn, ms, kind: 'timeout' }; list.push(t); return t; }, clearTimeout: t => { const i = list.indexOf(t); if (i >= 0) list.splice(i, 1); }, setInterval: (fn, ms) => { const t = { fn, ms, kind: 'interval' }; list.push(t); return t; }, clearInterval: t => { const i = list.indexOf(t); if (i >= 0) list.splice(i, 1); } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('UpdateWatcher consulta al iniciar y cada 15 minutos por defecto', async () => {
  const timers = fakeTimers(); let calls = 0; const results = [];
  const watcher = new UpdateWatcher({ check: async () => { calls++; return { available: true, latest: '9.9.9' }; }, onResult: r => results.push(r.latest), timers }).start(4000);
  assert.equal(timers.list.find(t => t.kind === 'interval').ms, 15 * 60 * 1000);
  assert.equal(timers.list.find(t => t.kind === 'timeout').ms, 4000);
  timers.list.find(t => t.kind === 'timeout').fn(); await tick();
  timers.list.find(t => t.kind === 'interval').fn(); await tick();
  assert.equal(calls, 2); assert.deepEqual(results, ['9.9.9', '9.9.9']);
  watcher.stop(); assert.equal(timers.list.length, 0);
});

test('UpdateWatcher atiende señales sin repetir consultas muy seguidas', async () => {
  let now = 0, calls = 0;
  const watcher = new UpdateWatcher({ check: async () => { calls++; return null; }, minGap: 15000, now: () => now, timers: fakeTimers() });
  assert.equal(watcher.poke('ventana'), true); await tick();
  now = 5000; assert.equal(watcher.poke('barra'), false, 'demasiado pronto');
  now = 16000; assert.equal(watcher.poke('reanudar'), true); await tick();
  assert.equal(calls, 2);
});

test('UpdateWatcher reintenta pronto si no hay conexión', async () => {
  const timers = fakeTimers(); let calls = 0;
  const watcher = new UpdateWatcher({ check: async () => { calls++; throw new Error('sin red'); }, timers });
  watcher.poke('inicio', true); await tick(); await tick();
  const retry = timers.list.find(t => t.kind === 'timeout');
  assert.equal(retry.ms, 20000);
  retry.fn(); await tick(); assert.equal(calls, 2);
});
