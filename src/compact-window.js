// «Solo transmitir»: en Inicio la ventana se achica a lo que ocupa el botón; al elegir qué compartir,
// al transmitir o al abrir un panel crece, y al volver a Inicio regresa a su tamaño y lugar.
const COMPACT_WIDTH = 440, EXPANDED = { width: 900, height: 640 }, FULL = { width: 1080, height: 740 };
const startHeight = avatar => avatar ? 430 : 300; // aproximado; la pantalla informa el alto exacto al cargar

// Ventana del tamaño pedido con el mismo centro, siempre dentro del área de trabajo.
function centered(bounds, size, area) {
  const width = Math.min(size.width, area.width), height = Math.min(size.height, area.height);
  const put = (start, length, min, space) => Math.max(min, Math.min(Math.round(start + length / 2), min + space));
  const x = put(bounds.x, bounds.width - width, area.x, area.width - width), y = put(bounds.y, bounds.height - height, area.y, area.height - height);
  return { x, y, width, height };
}

class CompactWindow {
  constructor({ win, areaOf, compact = false }) {
    Object.assign(this, { win, areaOf, compact }); this.size = EXPANDED; this.home = null; this.opened = null; this.pending = null; this.height = 0;
    if (compact) { this.height = win.getBounds().height; this.lock(true); }
    win.on('restore', () => { if (this.pending !== null) { const height = this.pending; this.pending = null; this.set(height); } });
  }
  lock(on) { this.win.setResizable(!on); this.win.setMaximizable(!on); }
  minimum(area) {
    return this.compact ? [Math.min(COMPACT_WIDTH, area.width), Math.min(this.height, area.height)] : [Math.min(640, area.width), Math.min(420, area.height)];
  }
  // height: alto del contenido de Inicio; 0 = tamaño normal.
  set(height) {
    const { win } = this;
    if (win.isDestroyed()) return;
    if (win.isMinimized()) { this.pending = height; return; } // se ajusta al volver a abrirla
    this.pending = null;
    if (!height) { if (this.compact) this.expand(this.size); return; }
    height = Math.max(180, Math.min(560, Math.ceil(height)));
    if (this.compact && height === this.height) return;
    if (win.isFullScreen()) win.setFullScreen(false);
    if (win.isMaximized()) win.unmaximize();
    const now = win.getBounds(), area = this.areaOf(now), size = { width: COMPACT_WIDTH, height };
    // Ya pequeña, la esquina de arriba queda fija: solo cambia el alto.
    let from = this.compact ? { ...this.place(now), ...size } : now;
    if (!this.compact && this.opened) {
      // Solo si el usuario la cambió: con escala de 125 % Windows redondea y sumaría píxeles en cada vuelta.
      if (Math.abs(now.width - this.opened.width) > 3 || Math.abs(now.height - this.opened.height) > 3) this.size = { width: now.width, height: now.height };
      // Si nadie la movió, vuelve justo donde estaba.
      if (Math.abs(now.x - this.opened.x) < 3 && Math.abs(now.y - this.opened.y) < 3) from = { ...this.home, ...size };
    }
    this.compact = true; this.height = height;
    const bounds = centered(from, size, area);
    this.resize(bounds); this.lock(true); this.win.setBounds(bounds); // al fijar el tamaño Windows le suma unos píxeles
    this.placed = { asked: bounds, real: this.win.getBounds() };
  }
  // Sin moverla, vale el lugar pedido y no el que Windows redondeó: así no se corre de a poco.
  place(now) {
    const kept = this.placed && Math.abs(now.x - this.placed.real.x) < 3 && Math.abs(now.y - this.placed.real.y) < 3;
    return kept ? this.placed.asked : now;
  }
  expand(size) {
    const now = this.win.getBounds(), area = this.areaOf(now);
    this.home = this.place(now); this.compact = false; this.lock(false);
    this.resize(centered(now, size, area)); this.opened = this.win.getBounds();
  }
  // Al dejar «Solo transmitir» con todas las herramientas a la vista hace falta más espacio.
  full() {
    this.pending = null; this.size = EXPANDED; this.opened = null;
    if (this.win.isMaximized() || this.win.isFullScreen()) return;
    const now = this.win.getBounds();
    if (this.compact) { this.compact = false; this.lock(false); }
    if (now.width < FULL.width || now.height < FULL.height) this.resize(centered(now, { width: Math.max(now.width, FULL.width), height: Math.max(now.height, FULL.height) }, this.areaOf(now)));
  }
  resize(bounds) {
    this.win.setResizable(true);
    this.win.setMinimumSize(...this.minimum(this.areaOf(bounds))); this.win.setBounds(bounds);
  }
}
module.exports = { CompactWindow, centered, startHeight, COMPACT_WIDTH, EXPANDED, FULL };
