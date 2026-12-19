const test = require('node:test');
const assert = require('node:assert/strict');
const drivers = require('../src/drivers');
const { diagnose } = require('../src/diagnostics');

const realtek = { id: 'HDAUDIO\\X', name: 'Realtek(R) Audio', class: 'MEDIA', version: '6.0.9906.1', hardwareIds: ['HDAUDIO\\FUNC_01&VEN_10EC&DEV_0257&SUBSYS_17AA8098&REV_1000', 'HDAUDIO\\FUNC_01&VEN_10EC&DEV_0257&SUBSYS_17AA8098'], compatibleIds: ['HDAUDIO\\FUNC_01&VEN_10EC&DEV_0257', 'HDAUDIO\\FUNC_01&VEN_10EC', 'HDAUDIO\\FUNC_01'] };
const row = (id, title, products, date, version, size) => `<tr id="${id}_R0" style=""><td id="${id}_C0_R0"></td><td id="${id}_C1_R0"><a>${title}</a></td><td id="${id}_C2_R0">${products}</td><td id="${id}_C3_R0">Drivers (Sound)</td><td id="${id}_C4_R0">${date}</td><td id="${id}_C5_R0">${version}</td><td id="${id}_C6_R0"><span id="${id}_size">13 MB</span><span class="noDisplay" id="${id}_originalSize">${size}</span></td></tr>`;
const A = '46a0f01a-89de-4823-b813-0717882c9e98', B = '85637bfe-c7ce-42f6-bacb-c8ed777c900a', C = '3d65e6f5-89b7-4cb6-a137-60b490af0dfa';
const html = row(A, 'Realtek MEDIA Driver Update (6.0.10042.1)', 'Windows 11 Client, version 25H2 and later', '9/7/2026', '6.0.10042.1', 14099718)
  + row(B, 'Realtek Driver Update (6.0.9906.1)', 'Windows 11 Client, version 24H2', '10/27/2025', '6.0.9906.1', 13640113)
  + row(C, 'Realtek ARM64 Driver (7.0.1)', 'Windows 11 Client', '1/2/2026', '7.0.1', 1);

test('nunca se busca con la Id genérica (evita drivers de otro equipo)', () => {
  assert.deepEqual(drivers.specificIds(realtek), ['HDAUDIO\\FUNC_01&VEN_10EC&DEV_0257&SUBSYS_17AA8098&REV_1000', 'HDAUDIO\\FUNC_01&VEN_10EC&DEV_0257&SUBSYS_17AA8098', 'HDAUDIO\\FUNC_01&VEN_10EC&DEV_0257']);
  assert.deepEqual(drivers.specificIds({ hardwareIds: ['PCI\\CC_030000', 'HDAUDIO\\FUNC_01'] }), []);
  assert.deepEqual(drivers.specificIds({ hardwareIds: ['ACPI\\MSFT0101'] }), ['ACPI\\MSFT0101']);
});

test('catálogo: filas, sin ARM64, más nuevas primero y comparadas con la instalada', () => {
  const rows = drivers.parseCatalog(html);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { id: A, title: 'Realtek MEDIA Driver Update (6.0.10042.1)', products: 'Windows 11 Client, version 25H2 and later', classification: 'Drivers (Sound)', date: '2026-09-07', version: '6.0.10042.1', size: 14099718 });
  const picked = drivers.pickDrivers(rows, '6.0.9906.1', 'Windows 11');
  assert.deepEqual(picked.map(d => [d.version, d.compare]), [['6.0.10042.1', 1], ['6.0.9906.1', 0]]);
});

test('búsqueda: de la Id más específica a la menos, hasta encontrar', async () => {
  const asked = [];
  const fetch = async url => { asked.push(decodeURIComponent(url.split('q=')[1])); return { ok: true, text: async () => (asked.length === 2 ? html : '<table></table>') }; };
  const result = await drivers.searchDevice(realtek, { fetch, osName: 'Windows 11' });
  assert.equal(asked.length, 2); assert.equal(result.searched, realtek.hardwareIds[1]); assert.equal(result.drivers[0].version, '6.0.10042.1');
});

test('descarga: solo enlaces oficiales de Windows Update con huella', async () => {
  const ok = "downloadInformation[0].files[0].url = 'https://catalog.s.download.windowsupdate.com/c/x.cab';\ndownloadInformation[0].files[0].digest = 'UHUFQAEqWNEfULC+XfPaZsntCfw=';";
  assert.deepEqual(await drivers.downloadInfo(A, { fetch: async () => ({ text: async () => ok }) }), { url: 'https://catalog.s.download.windowsupdate.com/c/x.cab', digest: 'UHUFQAEqWNEfULC+XfPaZsntCfw=' });
  await assert.rejects(drivers.downloadInfo(A, { fetch: async () => ({ text: async () => ok.replace('catalog.s.download.windowsupdate.com', 'evil.example') }) }));
  await assert.rejects(drivers.downloadInfo('x; drop', { fetch: async () => ({}) }));
});

test('NVIDIA: versión de Windows a versión NVIDIA y búsqueda del producto', async () => {
  assert.equal(drivers.nvidiaVersion('32.0.16.1771'), '617.71');
  assert.equal(drivers.nvidiaVersion('32.0.15.8205'), '582.05');
  const xml = '<LookupValue ParentID="129"><Name>GeForce RTX 4050 Laptop GPU</Name><Value>1008</Value></LookupValue>';
  const urls = [];
  const fetch = async url => { urls.push(url); return url.includes('lookupValueSearch') ? { text: async () => xml } : { json: async () => ({ IDS: [{ downloadInfo: { Version: '621.47', ReleaseDateTime: 'Tue Dec 01, 2026', Name: 'GeForce%20Game%20Ready%20Driver', DownloadURL: 'https://us.download.nvidia.com/Windows/621.47/621.47-notebook-win10-win11-64bit-international-dch-whql.exe', DownloadURLFileSize: '1.04 GB' } }] }) }; };
  const latest = await drivers.nvidiaLatest('NVIDIA GeForce RTX 4050 Laptop GPU', { fetch });
  assert.equal(latest.version, '621.47'); assert.match(urls[1], /psid=129&pfid=1008&osID=135/);
  assert.equal(await drivers.nvidiaLatest('NVIDIA Tarjeta Desconocida', { fetch }), null);
});

test('diagnóstico: disco lleno, sin DNS, dispositivo sin driver y servicio de audio detenido', () => {
  const GB = 1024 ** 3, now = Date.parse('2026-12-18T12:00:00Z');
  const report = {
    system: { os: 'Windows 11 Pro', build: '26100', boot: '2026-12-17T08:00:00Z', activated: true },
    cpu: { name: 'Intel Core i3', cores: 2, threads: 4, load: 20 },
    memory: { total: 4 * GB, free: 1 * GB, committedPercent: 60, modules: [{ size: 4 * GB, speed: 2400 }] },
    disks: [{ name: 'WD Blue', media: 'HDD', bus: 'SATA', health: 'Healthy', size: 500 * GB }],
    volumes: [{ letter: 'C', size: 120 * GB, free: 5 * GB, health: 'Healthy' }],
    diskEvents: [{ id: 153, provider: 'disk', time: '2026-12-01T10:00:00Z' }],
    gpus: [], network: { adapters: [{ name: 'Wi-Fi', description: 'Intel', status: 'Up', speed: '144 Mbps' }], gatewayMs: 3, internetMs: 12, dns: false },
    audio: { devices: [{ name: 'Realtek', status: 'OK' }], endpoints: [{ name: 'Altavoces', status: 'OK' }], services: [{ name: 'Audiosrv', running: false }] },
    problemDevices: [{ name: 'Lector de huellas', code: 28 }], stability: { index: 8, blueScreens: 0, unexpectedShutdowns: 0, hardwareErrors: 0, appCrashes: [] },
    security: { antivirus: ['Windows Defender'], defenderRealtime: true, defenderEnabled: true, defenderSignatureAge: 0, firewall: [{ name: 'Domain', enabled: true }], secureBoot: true, tpmReady: true },
    services: [], software: { startup: 5, programs: 40, lastUpdate: '2026-12-10T00:00:00Z' }
  };
  const result = diagnose(report, { now });
  const by = id => result.categories.find(cat => cat.id === id);
  assert.equal(result.status, 'error');
  assert.equal(by('disk').status, 'error'); assert.ok(by('disk').findings.some(f => f.action === 'fix:cleanup'));
  assert.ok(by('disk').findings.some(f => /mecánico/.test(f.text)));
  assert.ok(by('network').findings.some(f => f.level === 'error' && f.action === 'fix:network'));
  assert.ok(by('devices').findings.some(f => /no tiene controlador/.test(f.text) && f.action === 'drivers'));
  assert.ok(by('audio').findings.some(f => f.action === 'fix:audio'));
  assert.equal(by('memory').status, 'warn'); assert.equal(by('cpu').status, 'warn');
  assert.equal(by('security').status, 'ok');
  assert.equal(diagnose(null), null);
});
