// Aviso de la barra flotante: «Tienes actualizaciones pendientes» (del sistema operativo).
// Consulta Windows Update una vez al día (solo lee, ver native/os-updates-check.ps1) y, con la barra
// a la vista, el avatar lo dice en un globo de texto. Se repite cada 4 horas mientras sigan pendientes.
const TEXT = 'Tienes actualizaciones pendientes';
const CHECK_EVERY = 24 * 3600 * 1000, RETRY_AFTER = 3600 * 1000, REPEAT_EVERY = 4 * 3600 * 1000;

class OsUpdatesNotice {
  // check(): cantidad pendiente (o lanza error). show(texto): true si el globo se pudo mostrar.
  constructor({ check, show, now = Date.now }) {
    Object.assign(this, { check, show, now });
    this.pending = 0; this.nextCheck = 0; this.nextShow = 0; this.checking = false; this.timer = null; this.again = false;
  }
  start({ delay = 60000, every = 30000 } = {}) {
    this.nextCheck = this.now() + delay;
    this.timer = setInterval(() => { void this.tick(); }, every); this.timer.unref?.();
    return this;
  }
  stop() { clearInterval(this.timer); this.timer = null; }
  // Se instaló o buscó algo: vuelve a contar pronto.
  recheck(delay = 0) { if (this.checking) this.again = true; else this.nextCheck = Math.min(this.nextCheck, this.now() + delay); }
  async tick() {
    if (!this.checking && this.now() >= this.nextCheck) {
      this.checking = true;
      try { this.pending = Math.max(0, Number(await this.check()) || 0); this.nextCheck = this.now() + CHECK_EVERY; }
      catch { this.nextCheck = this.now() + RETRY_AFTER; } // sin internet: conserva lo último que se supo
      this.checking = false;
      if (this.again) { this.again = false; this.nextCheck = this.now(); }
    }
    if (this.checking || !this.pending || this.now() < this.nextShow) return;
    // Barra oculta u ocupada (menú abierto, arrastre, transmisión): se intenta en la próxima revisión.
    if (this.show(TEXT)) this.nextShow = this.now() + REPEAT_EVERY;
  }
}
module.exports = { OsUpdatesNotice, TEXT, CHECK_EVERY, RETRY_AFTER, REPEAT_EVERY };
