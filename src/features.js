// Funciones visibles: qué herramientas muestra LumaCast en este equipo. Por ejemplo, «Solo transmitir»
// en los PC de una sala de reuniones. Se guarda la lista de lo que se ve (una herramienta nueva de una
// versión futura no aparece sola en un equipo limitado). Ocultar no desinstala ni detiene nada: es para
// simplificar la pantalla, no una barrera de seguridad.
const crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
const FEATURES = [
  { id: 'cast', name: 'Transmitir pantalla' }, { id: 'remote', name: 'Conexión remota' }, { id: 'voice', name: 'Transcripción' },
  { id: 'internet', name: 'Internet y conexiones' }, { id: 'capture', name: 'Captura de pantalla' }, { id: 'record', name: 'Grabar pantalla' },
  { id: 'osupdates', name: 'Actualizar Windows' }, { id: 'fixall', name: 'Arregla todo' },
  { id: 'diag', name: 'Diagnóstico del PC' }, { id: 'drivers', name: 'Controladores' },
  { id: 'tpm', name: 'TPM' }, { id: 'sap', name: 'SAP' }, { id: 'vpn', name: 'VPN' },
  { id: 'ai', name: 'Asistente de IA' }, { id: 'weather', name: 'Clima' }, { id: 'dock', name: 'Dock del escritorio' },
  { id: 'look', name: 'Cambiar tema y avatar' }, { id: 'update', name: 'Actualizar LumaCast' }, { id: 'lab', name: 'En desarrollo' },
  // Apariencia (extra): no son herramientas, así que no cuentan para «Solo transmitir».
  { id: 'avatar', name: 'Avatar', extra: true }, { id: 'widget', name: 'Barra flotante', extra: true }
];
const IDS = FEATURES.map(item => item.id), EXTRAS = FEATURES.filter(item => item.extra).map(item => item.id);
const toolsOf = list => list.filter(id => !EXTRAS.includes(id));
// Burbujas de la barra flotante y órdenes que dependen de cada función.
const { CATALOG } = require('./bubbles');
const BUBBLES = { ...Object.fromEntries(CATALOG.filter(item => item.feature).map(item => [item.id, item.feature])), 'tool-theme': 'look', 'tool-update': 'update', 'tool-weather': 'weather', 'tool-edit': 'widget' };
const COMMANDS = { transmit: 'cast', internet: 'internet', vpn: 'vpn', 'vpn-connect': 'vpn', theme: 'look', updates: 'update', weather: 'weather', ...Object.fromEntries(CATALOG.filter(item => item.command).map(item => [item.command, item.feature])) };
const UNLOCK_TIME = 10 * 60 * 1000, MAX_TRIES = 5, WAIT_AFTER = 30000;
const hashPin = (pin, salt) => crypto.scryptSync(pin, Buffer.from(salt, 'hex'), 32).toString('hex');

class Features {
  constructor({ file, now = Date.now }) {
    Object.assign(this, { file, now }); this.shown = null; this.pin = null; this.unlockedUntil = 0; this.tries = 0; this.waitUntil = 0;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      // Guardado antes de existir «Avatar» y «Barra flotante» (sin version): se siguen viendo.
      const known = Array.isArray(saved.shown) && (saved.version >= 2 ? saved.shown : [...saved.shown, ...EXTRAS]);
      if (known) { const list = IDS.filter(id => known.includes(id)); if (toolsOf(list).length && list.length < IDS.length) this.shown = list; }
      if (/^[0-9a-f]{32}$/.test(saved.pin?.salt) && /^[0-9a-f]{64}$/.test(saved.pin?.hash)) this.pin = { salt: saved.pin.salt, hash: saved.pin.hash };
    } catch {}
  }
  allows(id) { return !this.shown || this.shown.includes(id); }
  allowsCommand(command) { return !COMMANDS[command] || this.allows(COMMANDS[command]); }
  // «Solo transmitir»: no hay burbujas que elegir.
  hiddenBubbles() { const only = this.state().castOnly; return Object.keys(BUBBLES).filter(id => !this.allows(BUBBLES[id]) || (only && id === 'tool-edit')); }
  get needsPin() { return !!this.pin && this.now() >= this.unlockedUntil; }
  state() {
    const tools = toolsOf(this.shown || IDS);
    return { features: FEATURES, shown: this.shown || [...IDS], restricted: !!this.shown, castOnly: tools.length === 1 && tools[0] === 'cast', hasPin: !!this.pin, needsPin: this.needsPin };
  }
  unlock(pin) {
    if (!this.pin) return this.state();
    const wait = Math.ceil((this.waitUntil - this.now()) / 1000);
    if (wait > 0) throw new Error(`Demasiados intentos. Espera ${wait} segundos.`);
    const given = hashPin(String(pin || '').slice(0, 20), this.pin.salt);
    if (!crypto.timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(this.pin.hash, 'hex'))) {
      if (++this.tries >= MAX_TRIES) { this.tries = 0; this.waitUntil = this.now() + WAIT_AFTER; }
      throw new Error('PIN incorrecto.');
    }
    this.tries = 0; this.unlockedUntil = this.now() + UNLOCK_TIME;
    return this.state();
  }
  lock() { this.unlockedUntil = 0; }
  // pin: texto = PIN nuevo; null = quitarlo; sin definir = queda igual.
  save({ shown, pin } = {}) {
    if (this.needsPin) throw new Error('Escribe el PIN para cambiar las funciones visibles.');
    const list = IDS.filter(id => Array.isArray(shown) && shown.includes(id));
    if (!toolsOf(list).length) throw new Error('Deja al menos una función a la vista.');
    let next = this.pin;
    if (pin === null) next = null;
    else if (pin !== undefined) {
      if (!/^\d{4,8}$/.test(String(pin))) throw new Error('El PIN debe tener entre 4 y 8 números.');
      const salt = crypto.randomBytes(16).toString('hex'); next = { salt, hash: hashPin(String(pin), salt) };
    }
    const visible = list.length === IDS.length ? null : list;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify({ version: 2, shown: visible, pin: next }, null, 2)); fs.renameSync(this.file + '.tmp', this.file);
    this.shown = visible; this.pin = next; this.lock();
    return this.state();
  }
}
module.exports = { Features, FEATURES, IDS, EXTRAS, BUBBLES, COMMANDS };
