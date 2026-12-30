// Central de conexión remota de LumaCast. Solo presenta a los dos equipos: el video, el teclado, el
// mouse y los datos del equipo viajan directo entre ellos, cifrados (WebRTC), y nunca pasan por aquí.
//   - ID de 9 dígitos por equipo, asignada sola y ligada a su clave Ed25519 (se prueba con una firma).
//   - Cualquier equipo puede llamar a otro si conoce su ID. Los de TI (activados con el código secreto
//     CODIGO_TI) se identifican como tales y además ven el estado del equipo y aplican arreglos.
//   - El otro equipo siempre debe aceptar; hasta entonces no se pasa ningún dato de la conexión.
// Sin estado en memoria: todo está en el almacén o adjunto a cada conexión, porque Cloudflare puede
// dormir el proceso entre mensajes.
// Mensajes del paso de respaldo por día (Cloudflare gratis incluye cerca de 2 millones): al llegar aquí se
// corta solo el respaldo, y siguen funcionando las ID, las llamadas y la conexión directa.
const RELAY_DAY = 1500000;
const RING_MS = 60000, SESSION_MS = 4 * 3600000;
const MAX_MESSAGE = 64 * 1024;
const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const clean = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const bytes = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
const encode = text => new TextEncoder().encode(text);

async function sameSecret(a, b) {
  const [x, y] = await Promise.all([a, b].map(async value => new Uint8Array(await crypto.subtle.digest('SHA-256', encode(value)))));
  let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export class Hub {
  // store: { get, put, delete } asíncrono · sockets(): conexiones abiertas · env: secretos
  constructor({ store, sockets, env = {}, now = Date.now, fetch: fetchApi = (...args) => fetch(...args) }) {
    Object.assign(this, { store, sockets, env, now, fetchApi });
  }
  send(ws, message) { try { ws.send(JSON.stringify(message)); } catch { /* conexión cerrada */ } }
  info(ws) { return ws.deserializeAttachment() || {}; }
  find(id) { return this.sockets().find(ws => this.info(ws).id === id); }
  // Contador por ventana de tiempo (intentos de código, registros y llamadas).
  async limited(name, max, windowMs) {
    const key = 'n:' + name, entry = await this.store.get(key), now = this.now();
    const current = entry && entry.until > now ? entry : { count: 0, until: now + windowMs };
    current.count++; await this.store.put(key, current);
    return current.count > max;
  }
  open(ws, ip) {
    const nonce = crypto.randomUUID() + crypto.randomUUID();
    ws.serializeAttachment({ nonce, ip });
    this.send(ws, { t: 'challenge', nonce });
  }
  async message(ws, text) {
    if (typeof text !== 'string' || text.length > MAX_MESSAGE) return ws.close(1009, 'Mensaje demasiado grande');
    let message; try { message = JSON.parse(text); } catch { return; }
    const me = this.info(ws);
    if (message?.t === 'auth') return this.auth(ws, me, message);
    if (!me.id) return ws.close(4003, 'Falta identificarse');
    if (message.t === 'tech') return this.tech(ws, me, message);
    if (message.t === 'status') return this.status(ws, me, message);
    if (message.t === 'call') return this.call(ws, me, message);
    if (message.t === 'answer') return this.answer(me, message);
    if (message.t === 'signal') return this.signal(me, message);
    if (message.t === 'end') return this.end(me, message);
  }
  async auth(ws, me, { key, sig }) {
    if (me.id || !me.nonce) return;
    let valid = false;
    try {
      const raw = bytes(String(key));
      if (raw.length === 32) {
        const publicKey = await crypto.subtle.importKey('raw', raw, { name: 'Ed25519' }, false, ['verify']);
        valid = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, bytes(String(sig)), encode('lumacast-remoto:' + me.nonce));
      }
    } catch { valid = false; }
    if (!valid) return ws.close(4003, 'Firma no válida');
    let record = await this.store.get('k:' + key);
    if (!record) {
      if (await this.limited('reg:' + me.ip, 60, 3600000)) return ws.close(4029, 'Demasiados equipos nuevos');
      let id; do { id = String(100000000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000000); } while (await this.store.get('i:' + id));
      record = { id, tech: false };
      await this.store.put('k:' + key, record); await this.store.put('i:' + id, key);
    }
    // La misma instalación se reconectó: la conexión anterior ya no sirve.
    const old = this.find(record.id);
    ws.serializeAttachment({ id: record.id, tech: record.tech, key, ip: me.ip });
    if (old && old !== ws) { old.serializeAttachment({}); try { old.close(4001, 'Conectado de nuevo'); } catch {} }
    this.send(ws, { t: 'ready', id: record.id, tech: record.tech });
  }
  async tech(ws, me, { code }) {
    if (!this.env.CODIGO_TI) return this.send(ws, { t: 'tech', ok: false, error: 'El servidor aún no tiene un código de TI configurado.' });
    if (await this.limited('ti:' + me.ip, 8, 3600000)) return this.send(ws, { t: 'tech', ok: false, error: 'Demasiados intentos: espera una hora.' });
    if (!(await sameSecret(String(code || ''), this.env.CODIGO_TI))) return this.send(ws, { t: 'tech', ok: false, error: 'El código de TI no es correcto.' });
    await this.store.put('k:' + me.key, { id: me.id, tech: true });
    ws.serializeAttachment({ ...me, tech: true });
    this.send(ws, { t: 'tech', ok: true });
  }
  status(ws, me, { ids }) {
    if (!Array.isArray(ids)) return;
    const online = new Set(this.sockets().map(item => this.info(item).id));
    this.send(ws, { t: 'status', online: ids.slice(0, 100).map(String).filter(id => online.has(id)) });
  }
  async call(ws, me, { to, name, ref }) {
    const fail = error => this.send(ws, { t: 'call-failed', ref, error });
    if (to === me.id) return fail('Esa es la ID de este mismo equipo.');
    if (await this.limited('call:' + me.id, 20, 60000)) return fail('Demasiados intentos seguidos: espera un minuto.');
    const target = /^\d{9}$/.test(String(to)) && this.find(String(to));
    if (!target) return fail('Ese equipo no está en línea. Revisa la ID y que LumaCast esté abierto allá.');
    // Nadie puede llenar de solicitudes a un equipo.
    if (await this.limited('ring:' + to, 10, 60000)) return fail('Ese equipo recibió muchas solicitudes: espera un minuto.');
    const sid = crypto.randomUUID();
    await this.store.put('s:' + sid, { tech: me.id, host: String(to), ok: false, until: this.now() + RING_MS });
    this.send(target, { t: 'ring', sid, from: me.id, name: clean(name, 60) || 'Otro equipo', tech: !!me.tech });
    this.send(ws, { t: 'calling', ref, sid });
  }
  // Sesión vigente en la que participa quien pregunta; devuelve también a la otra parte.
  async session(me, sid) {
    const session = /^[0-9a-f-]{36}$/.test(String(sid)) && await this.store.get('s:' + sid);
    if (!session || (session.tech !== me.id && session.host !== me.id)) return null;
    if (session.until < this.now()) { await this.store.delete('s:' + sid); return null; }
    return { ...session, other: session.tech === me.id ? session.host : session.tech };
  }
  async answer(me, { sid, ok, mode, reason }) {
    const session = await this.session(me, sid);
    if (!session || session.host !== me.id || session.ok) return;
    const tech = this.find(session.tech);
    if (!ok || !tech) {
      await this.store.delete('s:' + sid);
      if (tech) this.send(tech, { t: 'ended', sid, reason: ['rejected', 'busy', 'timeout'].includes(reason) ? reason : 'rejected' });
      else this.send(this.find(me.id), { t: 'ended', sid, reason: 'gone' });
      return;
    }
    const keys = { tech: crypto.randomUUID(), host: crypto.randomUUID() };
    await this.store.put('s:' + sid, { tech: session.tech, host: session.host, ok: true, until: this.now() + SESSION_MS, keys });
    const ice = await this.ice(), go = { t: 'go', sid, mode: mode === 'control' ? 'control' : 'view', ice };
    this.send(tech, { ...go, paso: keys.tech }); const host = this.find(me.id); if (host) this.send(host, { ...go, paso: keys.host });
  }
  // Paso de respaldo (relay.js): quién es, y cuánto se ha usado hoy.
  async relaySide(sid, key) {
    const session = /^[0-9a-f-]{36}$/.test(String(sid)) && await this.store.get('s:' + sid);
    if (!session?.ok || !session.keys || session.until < this.now()) return null;
    return ['tech', 'host'].find(side => session.keys[side] === key) || null;
  }
  async relaySpend(count) {
    const day = Math.floor(this.now() / 86400000), used = await this.store.get('paso'), total = (used?.day === day ? used.total : 0) + count;
    if (count) await this.store.put('paso', { day, total }); return total < RELAY_DAY;
  }
  async signal(me, { sid, data }) {
    const session = await this.session(me, sid);
    if (!session?.ok) return;
    const other = this.find(session.other); if (other) this.send(other, { t: 'signal', sid, data });
  }
  async end(me, { sid }) {
    const session = await this.session(me, sid);
    if (!session) return;
    await this.store.delete('s:' + sid);
    const other = this.find(session.other); if (other) this.send(other, { t: 'ended', sid, reason: 'ended' });
  }
  // STUN basta en casi todas las redes. Con TURN_KEY_ID y TURN_KEY_TOKEN (Cloudflare Realtime) también
  // funciona en redes que bloquean la conexión directa; el servidor de paso solo ve datos cifrados.
  async ice() {
    if (!this.env.TURN_KEY_ID || !this.env.TURN_KEY_TOKEN) return STUN;
    try {
      const response = await this.fetchApi(`https://rtc.live.cloudflare.com/v1/turn/keys/${this.env.TURN_KEY_ID}/credentials/generate-ice-servers`, { method: 'POST', headers: { Authorization: 'Bearer ' + this.env.TURN_KEY_TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl: SESSION_MS / 1000 }), signal: AbortSignal.timeout(4000) });
      const data = await response.json();
      return response.ok && data.iceServers ? [].concat(data.iceServers) : STUN;
    } catch { return STUN; }
  }
  // Borra contadores y sesiones vencidas (alarma diaria).
  async cleanup(entries) {
    for (const [key, value] of entries) if (value?.until < this.now()) await this.store.delete(key);
  }
}
