// Paso de respaldo: cuando una red bloquea la conexión directa, los dos equipos de una sesión aceptada
// se envían sus paquetes por aquí. Van cifrados de extremo a extremo por WebRTC (DTLS-SRTP): este
// servidor solo los reenvía, no puede ver la pantalla ni el teclado, y no guarda nada.
const MAX_MESSAGE = 64 * 1024, REPORT_MS = 60000;

export class Relay {
  // check(sid, clave): 'tech', 'host' o null · spend(n): suma al uso del día y dice si queda cupo
  constructor({ check, spend, now = Date.now }) { Object.assign(this, { check, spend, now }); this.sides = {}; this.count = 0; this.reported = now(); }
  async join(ws, sid, key) {
    const side = await this.check(sid, key); if (!side) return ws.close(4003, 'Sesión no válida');
    if (!(await this.spend(0))) return ws.close(4008, 'Sin cupo por hoy');
    const old = this.sides[side]; this.sides[side] = ws; if (old) try { old.close(4001, 'Conectado de nuevo'); } catch { /* ya cerrada */ }
  }
  message(ws, data) {
    const side = this.sides.tech === ws ? 'tech' : this.sides.host === ws ? 'host' : null; if (!side || typeof data === 'string') return;
    if (data.byteLength > MAX_MESSAGE) return ws.close(1009, 'Demasiado grande');
    this.count++; try { this.sides[side === 'tech' ? 'host' : 'tech']?.send(data); } catch { /* el otro lado se está reconectando */ }
    if (this.now() - this.reported > REPORT_MS) void this.report();
  }
  async report() {
    const count = this.count; this.count = 0; this.reported = this.now(); if (!count) return;
    if (!(await this.spend(count))) for (const ws of Object.values(this.sides)) try { ws?.close(4008, 'Sin cupo por hoy'); } catch { /* ya cerrada */ }
  }
  leave(ws) { for (const side of ['tech', 'host']) if (this.sides[side] === ws) this.sides[side] = null; return this.report(); }
}
