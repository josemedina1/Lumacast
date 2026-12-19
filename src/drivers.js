// Controladores desde fuentes oficiales: Catálogo de Microsoft Update (búsqueda por Id de hardware)
// y NVIDIA (la misma consulta que hace NVIDIA App). Aquí solo se busca; la descarga, la verificación
// de huella y firma y la instalación las hace el servicio de LumaCast.
const CATALOG = 'https://www.catalog.update.microsoft.com/';

// Ids que identifican el chip (fabricante y modelo). Las genéricas como «HDAUDIO\FUNC_01» o
// «PCI\CC_0300» llevan a controladores de OTRO equipo, así que nunca se buscan.
function specificIds(device) {
  const ids = [...(device.hardwareIds || []), ...(device.compatibleIds || [])].map(String);
  const good = ids.filter(id => /(VEN_|VID_|DEV_|PID_)[0-9A-F]{4}/i.test(id) && /(DEV_|PID_)[0-9A-F]{4}/i.test(id) && !/CC_[0-9A-F]{2,6}$/i.test(id));
  if (!good.length) for (const id of ids) if (/^ACPI\\[A-Z0-9]{7,8}$/i.test(id)) good.push(id);
  return [...new Set(good)].slice(0, 4);
}

const clean = text => String(text || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
function parseCatalog(html) {
  const rows = [];
  const pattern = /<tr id="([0-9a-f-]{36})_R\d+"[\s\S]*?<\/tr>/gi;
  let match;
  while ((match = pattern.exec(html))) {
    const id = match[1], row = match[0];
    const cell = n => clean((row.match(new RegExp(`id="${id}_C${n}_R\\d+">([\\s\\S]*?)</td>`, 'i')) || [])[1]);
    const size = Number((row.match(new RegExp(`id="${id}_originalSize">(\\d+)<`)) || [])[1] || 0);
    const [m, d, y] = cell(4).split('/').map(Number);
    rows.push({ id, title: cell(1), products: cell(2), classification: cell(3), date: y ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : '', version: cell(5), size });
  }
  return rows;
}

function compareVersions(a, b) {
  const pa = String(a || '').split('.').map(n => parseInt(n, 10) || 0), pb = String(b || '').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  return 0;
}

// Solo Windows 10/11 de 64 bits (x64), sin ARM64, más nuevos primero.
function pickDrivers(rows, installed, osName = '') {
  const win11 = /Windows 11/i.test(osName);
  return rows
    .filter(row => /Windows 1[01]/i.test(row.products) && !/arm64/i.test(row.title + ' ' + row.products))
    .filter(row => !win11 || /Windows 11/i.test(row.products) || !/Windows 11/i.test(rows.map(r => r.products).join(' ')))
    .map(row => ({ ...row, compare: installed ? compareVersions(row.version, installed) : 1 }))
    .sort((a, b) => compareVersions(b.version, a.version) || String(b.date).localeCompare(String(a.date)))
    .filter((row, index, list) => list.findIndex(other => other.version === row.version) === index)
    .slice(0, 6);
}

function parseDownload(text) {
  const url = (text.match(/downloadInformation\[0\]\.files\[0\]\.url = '([^']+)'/) || [])[1];
  const digest = (text.match(/downloadInformation\[0\]\.files\[0\]\.digest = '([^']+)'/) || [])[1];
  return url && digest ? { url, digest } : null;
}

async function searchDevice(device, { fetch = globalThis.fetch, osName = '' } = {}) {
  const ids = specificIds(device);
  if (!ids.length) return { ids, drivers: [], searched: null };
  for (const id of ids) {
    const response = await fetch(CATALOG + 'Search.aspx?q=' + encodeURIComponent(id), { headers: { 'User-Agent': 'Mozilla/5.0 LumaCast', 'Accept-Language': 'en-US,en;q=0.9' } });
    if (!response.ok) throw new Error('El Catálogo de Microsoft no respondió.');
    const drivers = pickDrivers(parseCatalog(await response.text()), device.version, osName);
    if (drivers.length) return { ids, drivers, searched: id };
  }
  return { ids, drivers: [], searched: ids[0] };
}

async function downloadInfo(updateId, { fetch = globalThis.fetch } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(updateId)) throw new Error('Controlador no válido.');
  const body = 'updateIDs=' + encodeURIComponent(JSON.stringify([{ size: 0, languages: '', uidInfo: updateId, updateID: updateId }]));
  const response = await fetch(CATALOG + 'DownloadDialog.aspx', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0 LumaCast' }, body });
  const info = parseDownload(await response.text());
  if (!info || !/^https:\/\/([a-z0-9-]+\.)*download\.windowsupdate\.com\//i.test(info.url)) throw new Error('No se encontró la descarga oficial del controlador.');
  return info;
}

// ---- NVIDIA ----
// Versión de Windows (32.0.16.1771) → versión NVIDIA (617.71).
function nvidiaVersion(windowsVersion) {
  const digits = String(windowsVersion || '').split('.').slice(-2).join('');
  return digits.length >= 5 ? `${digits.slice(-5, -2)}.${digits.slice(-2)}` : '';
}
function parseLookup(xml) {
  const items = [];
  const pattern = /<LookupValue[^>]*?ParentID="(\d+)"[^>]*>\s*<Name>([^<]+)<\/Name>\s*<Value>(\d+)<\/Value>/g;
  let match;
  while ((match = pattern.exec(xml))) items.push({ parent: Number(match[1]), name: match[2].trim(), value: Number(match[3]) });
  return items;
}
async function nvidiaLatest(gpuName, { fetch = globalThis.fetch, windows11 = true } = {}) {
  const name = String(gpuName || '').replace(/^NVIDIA\s+/i, '').trim();
  const products = parseLookup(await (await fetch('https://www.nvidia.com/Download/API/lookupValueSearch.aspx?TypeID=3')).text());
  const product = products.find(item => item.name.toLowerCase() === name.toLowerCase()) || products.find(item => item.name.toLowerCase() === name.toLowerCase().replace(/ laptop gpu$/, ''));
  if (!product) return null;
  const query = new URLSearchParams({ func: 'DriverManualLookup', psid: product.parent, pfid: product.value, osID: windows11 ? 135 : 57, languageCode: 1033, beta: 0, isWHQL: 1, dltype: -1, dch: 1, upCRD: 0, qnf: 0, sort1: 0, numberOfResults: 1 });
  const data = await (await fetch('https://gfwsl.geforce.com/services_toolkit/services/com/nvidia/services/AjaxDriverService.php?' + query)).json();
  const info = data?.IDS?.[0]?.downloadInfo;
  if (!info || !/^https:\/\/(us|international)\.download\.nvidia\.com\/Windows\/[0-9.]+\/[A-Za-z0-9._-]+\.exe$/i.test(info.DownloadURL)) return null;
  return { version: info.Version, date: info.ReleaseDateTime, name: decodeURIComponent(info.Name || 'GeForce Game Ready Driver'), url: info.DownloadURL, size: info.DownloadURLFileSize, product: product.name };
}

// Clases visibles en el panel, con nombre en español. El resto (software, extremos de audio, etc.) se oculta.
const CLASSES = { Display: 'Tarjeta de video', MEDIA: 'Sonido', Net: 'Red', Bluetooth: 'Bluetooth', Camera: 'Cámaras', Image: 'Cámaras y escáneres', Printer: 'Impresoras', USB: 'USB', HIDClass: 'Teclado, mouse y táctil', Keyboard: 'Teclado, mouse y táctil', Mouse: 'Teclado, mouse y táctil', SCSIAdapter: 'Almacenamiento', HDC: 'Almacenamiento', DiskDrive: 'Almacenamiento', Biometric: 'Huella y biometría', SecurityDevices: 'Seguridad (TPM)', Monitor: 'Monitores', Battery: 'Batería', System: 'Sistema y chipset', Firmware: 'Firmware', SmartCardReader: 'Lector de tarjetas', SDHost: 'Lector de tarjetas', Ports: 'Puertos', Sensor: 'Sensores', USBDevice: 'USB', Modem: 'Red', WPD: 'Dispositivos portátiles' };
function groupDevices(devices) {
  const list = (devices || []).filter(device => CLASSES[device.class] && device.present !== false && !/^(USB\\ROOT_HUB|ACPI\\PNP0[A-F0-9]{3}|ACPI_HAL)/i.test(device.id));
  return list.map(device => ({ ...device, group: CLASSES[device.class], ids: specificIds(device) }))
    .sort((a, b) => (b.problem ? 1 : 0) - (a.problem ? 1 : 0) || Object.values(CLASSES).indexOf(a.group) - Object.values(CLASSES).indexOf(b.group) || a.name.localeCompare(b.name));
}

module.exports = { specificIds, parseCatalog, pickDrivers, parseDownload, compareVersions, searchDevice, downloadInfo, nvidiaVersion, parseLookup, nvidiaLatest, groupDevices, CLASSES };
