// Qué fuente de captura corresponde a cada pantalla. Electron la indica en «display_id», pero llega
// vacío cuando Windows usa la captura antigua (sesión bloqueada, máquinas virtuales); entonces se busca por el número de
// dispositivo de Windows («screen:5:0» es \\.\DISPLAY6) y la posición de esa pantalla.
const { execFile } = require('node:child_process');
const { powershell } = require('./helper-host');

const SCRIPT = "Add-Type -AssemblyName System.Windows.Forms; foreach ($s in [Windows.Forms.Screen]::AllScreens) { $s.DeviceName + '|' + $s.Bounds.X + '|' + $s.Bounds.Y }";
let known = { key: '', list: null };

const deviceOf = source => { const match = /^screen:(\d+):/.exec(source.id || ''); return match ? Number(match[1]) + 1 : null; };
function parseLayout(text) {
  return String(text || '').split(/\r?\n/).map(line => /DISPLAY(\d+)[^|]*\|(-?\d+)\|(-?\d+)\s*$/.exec(line)).filter(Boolean).map(([, device, x, y]) => ({ device: Number(device), x: Number(x), y: Number(y) }));
}
function readLayout() {
  return new Promise(resolve => execFile(powershell(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 8000 }, (error, stdout) => resolve(error ? [] : parseLayout(stdout))));
}
// places: [{ id, x, y }] con la esquina de cada pantalla en píxeles de Windows.
function match(sources, id, places, layout) {
  const screens = sources.filter(source => source.id.startsWith('screen:')), wanted = String(id);
  const direct = screens.find(source => source.display_id === wanted); if (direct) return direct;
  if (screens.length === 1) return screens[0];
  const place = places.find(item => String(item.id) === wanted); if (!place) return null;
  const far = item => Math.abs(item.x - place.x) + Math.abs(item.y - place.y);
  const near = [...layout].sort((a, b) => far(a) - far(b))[0];
  // Si otra pantalla está más cerca de ese dispositivo, no es este.
  if (!near || places.some(item => item !== place && Math.abs(item.x - near.x) + Math.abs(item.y - near.y) < far(near))) return null;
  return screens.find(source => deviceOf(source) === near.device) || null;
}
async function screenSource(sources, display, screen, read = readLayout) {
  const displays = screen.getAllDisplays(), places = displays.map(item => { const rect = screen.dipToScreenRect ? screen.dipToScreenRect(null, item.bounds) : item.bounds; return { id: item.id, x: rect.x, y: rect.y }; });
  const direct = match(sources, display.id, places, []); if (direct) return direct;
  const key = JSON.stringify(places);
  if (known.key !== key || !known.list) known = { key, list: read() };
  const layout = await known.list; if (!layout.length) known = { key: '', list: null };
  return match(sources, display.id, places, layout);
}
module.exports = { screenSource, match, parseLayout };
