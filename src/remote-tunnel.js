// Respaldo de la conexión remota cuando una red bloquea el camino directo. Abre un puerto local que hace
// de «otro equipo» para WebRTC y lleva sus paquetes, ya cifrados, por la central (server/remoto/relay.js).
// Usa la misma salida a internet que la página web más común (WSS, puerto 443), que casi nunca se bloquea.
const dgram = require('node:dgram');
const os = require('node:os');
const WebSocket = require('ws');

const FLUSH_MS = 6, BATCH = 16000, QUEUE = 160 * 1024, SMALL = 300;
const localAddress = () => Object.values(os.networkInterfaces()).flat().find(item => item.family === 'IPv4' && !item.internal)?.address || '127.0.0.1';
// Varios paquetes por mensaje: [largo de 2 bytes][datos]…
function pack(packets) {
  const out = Buffer.allocUnsafe(packets.reduce((sum, item) => sum + item.length + 2, 0)); let at = 0;
  for (const item of packets) { out.writeUInt16BE(item.length, at); item.copy(out, at + 2); at += item.length + 2; } return out;
}
function unpack(data) {
  const list = []; for (let at = 0; at + 2 <= data.length;) { const size = data.readUInt16BE(at); at += 2; if (!size || at + size > data.length) break; list.push(data.subarray(at, at + size)); at += size; } return list;
}

class Tunnel {
  constructor({ url, sid, key, address, onReady, onDenied = () => {} }) { Object.assign(this, { url, sid, key, address: address || localAddress(), onReady, onDenied }); this.packets = []; this.size = 0; this.tries = 0; this.dropped = 0; }
  start() {
    const socket = this.socket = dgram.createSocket('udp4');
    socket.on('error', () => {}); socket.on('message', (data, from) => {
      if (from.address !== this.address) return; // solo este mismo equipo
      this.port = from.port;
      // Si la salida se atasca se descarta video, como haría una red normal: llega menos, pero al día.
      if (this.ws?.readyState !== WebSocket.OPEN || (this.ws.bufferedAmount > QUEUE && data.length > SMALL)) { this.dropped++; return; }
      this.packets.push(data); this.size += data.length + 2;
      if (this.size > BATCH) this.flush(); else this.timer ||= setTimeout(() => this.flush(), data.length < SMALL ? 2 : FLUSH_MS);
    });
    socket.bind(0, this.address, () => { try { socket.setRecvBufferSize(1 << 20); socket.setSendBufferSize(1 << 20); } catch { /* tamaño normal */ } this.connect(); });
    return this;
  }
  get candidate() { return { candidate: `candidate:1 1 udp 1 ${this.address} ${this.socket.address().port} typ host`, sdpMid: '0', sdpMLineIndex: 0 }; }
  connect() {
    if (this.stopped) return;
    const ws = this.ws = new WebSocket(this.url, { headers: { 'X-Luma-Paso': this.sid + '.' + this.key }, handshakeTimeout: 10000, maxPayload: 128 * 1024, perMessageDeflate: false });
    ws.on('open', () => { if (this.stopped) return; ws._socket?.setNoDelay(true); this.tries = 0; if (!this.told) { this.told = true; this.onReady(this.candidate, this.socket.address().port); } });
    // Al terminar aún llegan paquetes en camino: el puerto local ya está cerrado.
    ws.on('message', data => { if (this.port && !this.stopped) for (const item of unpack(data)) this.socket.send(item, this.port, this.address, () => {}); });
    ws.on('error', () => {});
    ws.on('close', code => { if (this.stopped) return; if (code === 4008) return this.onDenied(); this.retry = setTimeout(() => this.connect(), Math.min(5000, 400 * 2 ** this.tries++)); });
  }
  flush() { clearTimeout(this.timer); this.timer = null; if (this.stopped) return; const list = this.packets; this.packets = []; this.size = 0; if (list.length && this.ws?.readyState === WebSocket.OPEN) this.ws.send(pack(list), () => {}); }
  stop() { if (this.stopped) return; this.stopped = true; clearTimeout(this.timer); clearTimeout(this.retry); this.ws?.close(); const ws = this.ws; setTimeout(() => ws?.terminate(), 1000).unref?.(); try { this.socket.close(); } catch { /* ya cerrado */ } }
}
module.exports = { Tunnel, pack, unpack };
