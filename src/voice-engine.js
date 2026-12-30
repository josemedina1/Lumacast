// Motor de transcripción (TinyASR en WebAssembly) en un proceso aparte: no frena la ventana y, al
// cerrarlo, devuelve toda su memoria. Recibe audio mono de 16 kHz y responde palabras con su tiempo.
// Nada de esto usa internet.
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');

class Engine {
  constructor(exports) { this.x = exports; this.sessions = new Map(); this.file = 0; }
  static async load(folder) {
    const wasm = await WebAssembly.compile(fs.readFileSync(path.join(folder, 'tinyasr.wasm')));
    const { exports } = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } });
    const engine = new Engine(exports), read = name => zlib.gunzipSync(fs.readFileSync(path.join(folder, name)));
    const model = engine.put(read('en-es-it-pt.tzf.gz')), vad = engine.put(read('silero_vad.onnx.gz'));
    engine.models = engine.make((error, size) => exports.tinyasr_load(model.at, model.size, vad.at, vad.size, error, size));
    engine.free(model); engine.free(vad); return engine;
  }
  put(data) { const at = this.x.tinyasr_alloc(data.length); new Uint8Array(this.x.memory.buffer, at, data.length).set(data); return { at, size: data.length }; }
  free({ at, size }) { this.x.tinyasr_dealloc(at, size); }
  text(at) { if (!at) return ''; const memory = new Uint8Array(this.x.memory.buffer); return Buffer.from(memory.subarray(at, memory.indexOf(0, at))).toString('utf8'); }
  make(create) {
    const error = this.put(new Uint8Array(512)), made = create(error.at, error.size), message = this.text(error.at); this.free(error);
    if (!made) throw new Error(message || 'No se pudo iniciar el reconocimiento de voz.'); return made;
  }
  lang(code, create) { const text = this.put(Buffer.from(code + '\0')); try { return this.make((error, size) => create(text.at, error, size)); } finally { this.free(text); } }
  sound(pcm, use) {
    const at = this.x.tinyasr_alloc(pcm.length * 4); new Float32Array(this.x.memory.buffer, at, pcm.length).set(pcm);
    try { return use(at, pcm.length); } finally { this.x.tinyasr_dealloc(at, pcm.length * 4); }
  }
  // En vivo: una sesión por fuente (micrófono y audio del PC), así se sabe de qué lado se habló.
  start(source, code) { this.close(source); this.sessions.set(source, this.lang(code, (lang, error, size) => this.x.tinyasr_session_new(this.models, lang, this.x.tinyasr_clock(), 1, 1, error, size))); }
  push(source, pcm) { const session = this.sessions.get(source); return session ? this.events(this.sound(pcm, (at, count) => this.x.tinyasr_session_push(session, at, count))) : null; }
  finish(source) { const session = this.sessions.get(source); if (!session) return null; const result = this.events(this.x.tinyasr_session_finish(session)); this.close(source); return result; }
  close(source) { const session = this.sessions.get(source); if (session) this.x.tinyasr_session_free(session); this.sessions.delete(source); }
  events(at) {
    const words = []; let partial = null;
    for (const event of JSON.parse(this.text(at) || '[]')) {
      if (event.type === 'commit') words.push(...event.words);
      else if (event.type === 'partial') partial = [...event.open, ...event.tail].map(word => word.text).join(' ');
    }
    return { words, partial };
  }
  // Archivo grabado: solo la pasada completa, por trozos.
  fileStart(code) { this.fileStop(); this.file = this.lang(code, (lang, error, size) => this.x.tinyasr_file_new(this.models, lang, 1, error, size)); }
  fileStop() { if (this.file) this.x.tinyasr_file_free(this.file); this.file = 0; }
  drain() { const words = []; for (let at; (at = this.x.tinyasr_file_next(this.file));) words.push(...JSON.parse(this.text(at))); return words; }
  filePush(pcm) { this.sound(pcm, (at, count) => this.x.tinyasr_file_push(this.file, at, count)); return this.drain(); }
  fileEnd() { this.x.tinyasr_file_finish(this.file); const words = this.drain(); this.fileStop(); return words; }
}

if (process.parentPort) {
  const port = process.parentPort; let ready = null;
  const work = async message => {
    if (message.t === 'load') { ready = Engine.load(message.folder); await ready; return port.postMessage({ t: 'ready' }); }
    const engine = await ready; if (!engine) return;
    if (message.t === 'start') { for (const source of message.sources) engine.start(source, message.lang); }
    else if (message.t === 'audio') { const pcm = new Float32Array(message.pcm), result = engine.push(message.source, pcm); if (result) port.postMessage({ t: 'words', source: message.source, ...result, seconds: pcm.length / 16000 }); }
    else if (message.t === 'stop') { for (const source of [...engine.sessions.keys()]) port.postMessage({ t: 'words', source, ...engine.finish(source), partial: '', seconds: 0 }); port.postMessage({ t: 'stopped' }); }
    else if (message.t === 'file-start') engine.fileStart(message.lang);
    else if (message.t === 'file') port.postMessage({ t: 'file', ref: message.ref, words: engine.filePush(new Float32Array(message.pcm)) });
    else if (message.t === 'file-end') port.postMessage({ t: 'file', ref: message.ref, words: engine.fileEnd() });
  };
  let queue = Promise.resolve();
  port.on('message', ({ data }) => { queue = queue.then(() => work(data)).catch(error => port.postMessage({ t: 'error', message: error.message })); });
}
module.exports = { Engine };
