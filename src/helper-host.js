// Un solo proceso de PowerShell para la barra flotante (src/native/widget-helper.ps1): la red y el
// brillo del fondo comparten proceso (antes eran dos, de ~65 MB cada uno). Se abre al necesitarlo,
// con prioridad baja, y se cierra solo cuando nadie lo usa.
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const powershell = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const nativeScript = name => path.join(__dirname, 'native', name).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
// Un bloque de comandos leído del archivo no depende de la directiva de ejecución de Windows.
const scriptArgs = file => ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', "& ([ScriptBlock]::Create([System.IO.File]::ReadAllText('" + file.replace(/'/g, "''") + "')))"];

// Prioridad baja para los procesos auxiliares: Excel, Outlook o el navegador van primero.
function lowPriority(child) {
  try { if (child?.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* sin permiso: sigue igual */ }
}

const validTarget = target => (/^[A-Za-z0-9.:-]{1,253}$/.test(String(target || '')) ? String(target) : '');

class HelperHost {
  constructor({ spawnProcess = spawn, idleMs = 15000 } = {}) {
    Object.assign(this, { spawnProcess, idleMs });
    this.child = null; this.ready = false; this.buffer = ''; this.failed = 0;
    this.network = null; // { target, onSample }
    this.fullscreen = new Set(); this.fullLast = null; // funciones que reciben { mode, rect }
    this.waiting = []; this.backdropUsers = 0; this.idleTimer = null; this.restartTimer = null;
  }
  get available() { return !!this.child; }
  get busy() { return !!this.network || this.fullscreen.size > 0 || this.backdropUsers > 0 || this.waiting.length > 0; }
  start() {
    if (this.child || process.platform !== 'win32' || this.failed > 3) return;
    const child = this.spawnProcess(powershell(), scriptArgs(nativeScript('widget-helper.ps1')), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child; this.ready = false; this.buffer = '';
    lowPriority(child);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => this.read(chunk));
    const gone = () => {
      if (this.child !== child) return;
      this.child = null; this.ready = false; this.failed++;
      for (const done of this.waiting.splice(0)) done(null);
      // Si alguien lo sigue usando (la red), se abre de nuevo.
      clearTimeout(this.restartTimer);
      if (this.network || this.fullscreen.size) this.restartTimer = setTimeout(() => { if (this.network || this.fullscreen.size) this.start(); }, 5000);
    };
    child.on('exit', gone); child.on('error', gone); child.stdin.on('error', () => {});
  }
  read(chunk) {
    this.buffer += chunk; if (this.buffer.length > 65536) this.buffer = '';
    let end;
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end).trim(); this.buffer = this.buffer.slice(end + 1);
      if (line === 'R') { this.ready = true; this.failed = 0; if (this.network) this.write('net on ' + this.network.target); if (this.fullscreen.size) this.write('fs on ' + process.pid); continue; }
      if (line.startsWith('N ')) {
        let sample; try { sample = JSON.parse(line.slice(2)); } catch { continue; }
        this.network?.onSample(sample);
      } else if (line.startsWith('F ')) {
        const [mode, x, y, width, height] = line.slice(2).split(' ').map(Number);
        if (Number.isInteger(mode)) { this.fullLast = { mode, rect: width > 0 && height > 0 ? { x, y, width, height } : null }; for (const listener of this.fullscreen) listener(this.fullLast); }
      } else if (line === 'B' || line.startsWith('B ')) {
        const [mean, spread] = line.slice(2).split(' ').map(Number);
        this.waiting.shift()?.(Number.isFinite(mean) && Number.isFinite(spread) ? { mean, spread } : null);
      }
    }
  }
  write(text) { try { this.child?.stdin.write(text + '\n'); } catch { /* el proceso se cerró */ } }
  keepAlive() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => { if (!this.busy) this.close(); }, this.idleMs);
    this.idleTimer.unref?.();
  }
  // ---- Red ----
  startNetwork(target, onSample) {
    this.network = { target: validTarget(target), onSample };
    clearTimeout(this.idleTimer);
    this.start();
    if (this.ready) this.write('net on ' + this.network.target);
  }
  stopNetwork() {
    if (!this.network) return;
    this.network = null; clearTimeout(this.restartTimer);
    this.write('net off'); this.keepAlive();
  }
  // ---- Programas a pantalla completa (juegos, videos, presentaciones) ----
  watchFullscreen(onChange) {
    const first = !this.fullscreen.size; this.fullscreen.add(onChange); clearTimeout(this.idleTimer);
    this.start();
    if (!first) { if (this.fullLast) onChange(this.fullLast); }
    else if (this.ready) this.write('fs on ' + process.pid);
  }
  unwatchFullscreen(onChange) {
    if (!this.fullscreen.delete(onChange) || this.fullscreen.size) return;
    this.fullLast = null; this.write('fs off'); this.keepAlive();
  }
  // ---- Fondo de la barra ----
  useBackdrop() { this.backdropUsers = 1; clearTimeout(this.idleTimer); this.start(); }
  releaseBackdrop() { this.backdropUsers = 0; for (const done of this.waiting.splice(0)) done(null); this.keepAlive(); }
  sample(rect) {
    this.useBackdrop();
    if (!this.child || !this.ready || this.waiting.length) return Promise.resolve(null);
    return new Promise(resolve => {
      const timer = setTimeout(() => { const index = this.waiting.indexOf(done); if (index >= 0) this.waiting.splice(index, 1); resolve(null); }, 1500);
      const done = value => { clearTimeout(timer); resolve(value); };
      this.waiting.push(done);
      this.write([rect.x, rect.y, rect.width, rect.height].map(Math.round).join(' '));
    });
  }
  close() {
    clearTimeout(this.idleTimer); clearTimeout(this.restartTimer);
    const child = this.child; this.child = null; this.ready = false;
    for (const done of this.waiting.splice(0)) done(null);
    try { child?.stdin.end(); child?.kill(); } catch { /* ya cerrado */ }
  }
}

const shared = new HelperHost();
// ¿El programa a pantalla completa ocupa la pantalla donde están estos límites? El modo exclusivo cuenta
// en cualquiera: ponerle una ventana encima lo minimiza.
function coversDisplay({ mode, rect }, bounds, screen) {
  if (mode !== 1 || !rect) return mode > 0;
  const area = typeof screen.screenToDipRect === 'function' ? screen.screenToDipRect(null, rect) : rect;
  return screen.getDisplayMatching(area).id === screen.getDisplayMatching(bounds).id;
}
module.exports = { coversDisplay, HelperHost, shared, lowPriority, validTarget, powershell, nativeScript, scriptArgs };
