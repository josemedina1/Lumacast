// Captura de pantalla (AltGr + S), al estilo de Lightshot: congela la pantalla donde está el mouse y
// abre encima una ventana para elegir la zona (rectángulo, círculo, libre o pantalla completa),
// destacar con recuadros de color y copiar o guardar en PNG, JPG o WEBP.
const { BrowserWindow, desktopCapturer, screen, ipcMain, dialog, clipboard, ClipboardItem, app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const SHORTCUT = 'Control+Alt+S'; // AltGr = Ctrl + Alt en Windows
const FORMATS = { png: { name: 'Imagen PNG', magic: [0x89, 0x50, 0x4e, 0x47] }, jpg: { name: 'Imagen JPG', magic: [0xff, 0xd8, 0xff] }, webp: { name: 'Imagen WEBP', magic: [0x52, 0x49, 0x46, 0x46] } };
const MAX_BYTES = 200 * 1024 * 1024;

const pad = number => String(number).padStart(2, '0');
// «Captura 2026-12-21 10.30.15.png»: sin «:» (no se permite en nombres de archivo de Windows).
function fileName(format, date = new Date()) {
  return 'Captura ' + date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + '.' + pad(date.getMinutes()) + '.' + pad(date.getSeconds()) + '.' + format;
}
// Bytes de imagen que llegan de la ventana de captura: formato conocido, tamaño razonable y
// cabecera del formato correcta (nunca se escribe otra cosa al disco).
function checkImage(format, data) {
  const spec = FORMATS[format];
  if (!spec) throw new Error('Formato no válido.');
  const bytes = Buffer.from(data instanceof Uint8Array ? data : []);
  if (!bytes.length || bytes.length > MAX_BYTES) throw new Error('La imagen no es válida.');
  if (!spec.magic.every((byte, index) => bytes[index] === byte)) throw new Error('La imagen no es válida.');
  return bytes;
}

class ScreenCapture {
  constructor({ folder, testDir = '', onClosed = () => {} } = {}) {
    this.folder = folder || path.join(app.getPath('pictures'), 'Capturas-LumaCast');
    this.testDir = testDir; this.onClosed = onClosed;
    this.win = null; this.shot = null; this.lastFormat = 'png'; this.starting = false;
    const own = event => this.win && !this.win.isDestroyed() && event.sender === this.win.webContents;
    const on = (name, handler) => ipcMain.handle(name, (event, ...args) => { if (!own(event)) throw new Error('Origen no autorizado.'); return handler(...args); });
    on('capture-get', () => this.shot && { image: this.shot.image, format: this.lastFormat });
    // Portapapeles de Electron 44: se escribe un elemento «image/png».
    on('capture-copy', async data => { const bytes = checkImage('png', data); await clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]); this.close(); return { ok: true }; });
    on('capture-save', (format, data) => this.save(format, data));
    on('capture-close', () => { this.close(); return { ok: true }; });
  }
  get open() { return !!this.win && !this.win.isDestroyed(); }
  // Toma la pantalla donde está el mouse (en píxeles reales) y abre la ventana de selección encima.
  async start() {
    if (this.open) { this.win.focus(); return { ok: true }; }
    if (this.starting) return { ok: true };
    this.starting = true;
    try {
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const size = { width: Math.round(display.bounds.width * display.scaleFactor), height: Math.round(display.bounds.height * display.scaleFactor) };
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
      const source = sources.find(item => item.display_id === String(display.id)) || (sources.length === 1 ? sources[0] : null);
      if (!source || source.thumbnail.isEmpty()) throw new Error('No se pudo capturar la pantalla.');
      this.shot = { image: source.thumbnail.toDataURL(), display };
      const { bounds } = display;
      const win = new BrowserWindow({
        x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, show: false, title: 'LumaCast · Captura',
        frame: false, backgroundColor: '#000000', hasShadow: false, skipTaskbar: true, alwaysOnTop: true, enableLargerThanScreen: true,
        resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, thickFrame: false,
        webPreferences: { preload: path.join(__dirname, 'capture-preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true }
      });
      this.win = win;
      win.setAlwaysOnTop(true, 'screen-saver');
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', event => event.preventDefault());
      win.on('closed', () => { if (this.win === win) { this.win = null; this.shot = null; this.onClosed(); } });
      win.once('ready-to-show', () => { if (win.isDestroyed()) return; win.setBounds(bounds); win.show(); win.focus(); });
      await win.loadFile(path.join(__dirname, 'capture.html'));
      return { ok: true };
    } finally { this.starting = false; }
  }
  // Guardar: Windows pregunta dónde (la carpeta Imágenes\Capturas-LumaCast viene propuesta, con la
  // fecha y hora en el nombre). En pruebas se guarda directo en la carpeta de prueba.
  async save(format, data) {
    const bytes = checkImage(format, data);
    this.lastFormat = format;
    let file = '';
    if (this.testDir) file = path.join(this.testDir, fileName(format));
    else {
      fs.mkdirSync(this.folder, { recursive: true });
      this.win.setAlwaysOnTop(false);
      const result = await dialog.showSaveDialog(this.win, {
        title: 'Guardar captura', defaultPath: path.join(this.folder, fileName(format)), buttonLabel: 'Guardar',
        filters: [{ name: FORMATS[format].name, extensions: [format === 'jpg' ? 'jpg' : format, ...(format === 'jpg' ? ['jpeg'] : [])] }]
      });
      if (!this.open) return { ok: false, cancelled: true };
      if (result.canceled || !result.filePath) { this.win.setAlwaysOnTop(true, 'screen-saver'); this.win.focus(); return { ok: false, cancelled: true }; }
      file = result.filePath;
      if (!/\.(png|jpe?g|webp)$/i.test(file)) file += '.' + format;
    }
    await fs.promises.writeFile(file, bytes);
    this.close();
    return { ok: true, file };
  }
  close() { if (this.open) this.win.destroy(); }
}

module.exports = { ScreenCapture, SHORTCUT, FORMATS, fileName, checkImage };
