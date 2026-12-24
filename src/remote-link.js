// Enlace con la central de conexión remota (server/remoto): mantiene en línea a este equipo con su ID
// y pasa los mensajes para conectar con otro. La identidad es una clave Ed25519 creada en este equipo y
// guardada cifrada con Windows; la ID la asigna la central la primera vez.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const WebSocket = require('ws');

const SERVER = 'wss://lumacast-remoto.lumacast.workers.dev/enlace';
const PING_MS = 40000;

// file: identidad cifrada (crypto: safeStorage de Electron). Si no se puede leer, se crea otra.
function loadIdentity(file, safe) {
  try { return crypto.createPrivateKey({ key: Buffer.from(safe.decryptString(fs.readFileSync(file)), 'base64'), format: 'der', type: 'pkcs8' }); } catch { /* primera vez */ }
  if (!safe.isEncryptionAvailable()) throw new Error('Windows no permite guardar la identidad de este equipo.');
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, safe.encryptString(privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')));
  return privateKey;
}
const publicRaw = key => Buffer.from(crypto.createPublicKey(key).export({ format: 'jwk' }).x, 'base64url').toString('base64');
// Código de 4 dígitos que ven los dos lados, para confirmar por teléfono que es la misma solicitud.
const pairCode = sid => String(crypto.createHash('sha256').update('lumacast:' + sid).digest().readUInt32BE(0) % 10000).padStart(4, '0');
const formatId = id => String(id || '').replace(/(\d{3})(?=\d)/g, '$1 ');
const parseId = value => { const id = String(value || '').replace(/\D/g, ''); return id.length === 9 ? id : null; };

class RemoteLink extends EventEmitter {
  constructor({ key, server = SERVER, create = url => new WebSocket(url, { handshakeTimeout: 15000, maxPayload: 256 * 1024 }) }) {
    super(); Object.assign(this, { key, server, create });
    this.id = ''; this.tech = false; this.online = false; this.tries = 0; this.stopped = true;
  }
  start() { this.stopped = false; this.connect(); return this; }
  stop() { this.stopped = true; clearTimeout(this.timer); clearInterval(this.ping); this.ws?.terminate(); this.setOnline(false); }
  reconnectNow() { if (this.stopped || this.online) return; clearTimeout(this.timer); this.tries = 0; this.connect(); }
  setOnline(value) { if (this.online !== value) { this.online = value; this.emit('state'); } }
  connect() {
    this.ws?.removeAllListeners(); this.ws?.on('error', () => {}); this.ws?.terminate();
    const ws = this.ws = this.create(this.server);
    ws.on('open', () => {
      this.alive = true; clearInterval(this.ping);
      this.ping = setInterval(() => { if (!this.alive) return ws.terminate(); this.alive = false; try { ws.send('ping'); } catch { /* se cierra solo */ } }, PING_MS);
    });
    ws.on('message', data => {
      this.alive = true; const text = data.toString(); if (text === 'pong') return;
      let message; try { message = JSON.parse(text); } catch { return; }
      if (message.t === 'challenge') return this.send({ t: 'auth', key: publicRaw(this.key), sig: crypto.sign(null, Buffer.from('lumacast-remoto:' + message.nonce), this.key).toString('base64') });
      if (message.t === 'ready') { this.id = message.id; this.tech = !!message.tech; this.tries = 0; this.setOnline(true); this.emit('state'); return; }
      if (message.t === 'tech' && message.ok) { this.tech = true; this.emit('state'); }
      this.emit('message', message);
    });
    ws.on('error', () => {});
    ws.on('close', () => {
      clearInterval(this.ping); this.setOnline(false);
      if (this.stopped) return;
      const wait = Math.min(60000, 2000 * 2 ** Math.min(this.tries++, 5)) * (0.7 + Math.random() * 0.6);
      this.timer = setTimeout(() => this.connect(), wait); this.timer.unref?.();
    });
  }
  send(message) { try { this.ws?.send(JSON.stringify(message)); return true; } catch { return false; } }
}

module.exports = { RemoteLink, loadIdentity, publicRaw, pairCode, formatId, parseId, SERVER };
