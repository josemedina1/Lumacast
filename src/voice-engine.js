// Motor de transcripción (TinyASR en WebAssembly) en un proceso aparte: no frena la ventana y, al
// cerrarlo, devuelve toda su memoria. Recibe audio mono de 16 kHz y responde palabras con su tiempo.
// Nada de esto usa internet.
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');

const RATE = 16000, LANGS = 'es,en,pt,it', BEAM = 4; // BEAM 4: el modo preciso del motor
// Punto más callado entre dos posiciones: ahí se corta sin partir una palabra.
function quietest(pcm, from, to) {
  const size = 800; let best = from, low = Infinity;
  for (let at = from; at + size <= to; at += size / 2) { let sum = 0; for (let i = at; i < at + size; i++) sum += pcm[i] * pcm[i]; if (sum < low) { low = sum; best = at + size / 2; } }
  return best;
}
const join = (a, b) => { const all = new Float32Array(a.length + b.length); all.set(a); all.set(b, a.length); return all; };

// Idioma automático: corta el sonido en frases (por las pausas), detecta el idioma de cada una y la
// transcribe en ese idioma. Mientras se habla, una sesión en vivo muestra el texto provisorio.
class Phrases {
  constructor(engine, source, live) { Object.assign(this, { engine, source, live, lang: '', pcm: new Float32Array(0), at: 0, voiced: 0, quiet: 0, pauses: [], session: '' }); }
  push(chunk) {
    // En un equipo lento se deja el texto provisorio y se conserva el definitivo.
    const began = performance.now(), result = this.take(chunk); this.spent = (this.spent || 0) + performance.now() - began; this.total = (this.total || 0) + chunk.length / RATE;
    if (this.live && this.total > 15 && this.spent > this.total * 800) { this.live = false; this.engine.close(this.source); this.session = ''; } return result;
  }
  take(chunk) {
    const { engine } = this, before = this.pcm.length; this.pcm = join(this.pcm, chunk);
    const heard = engine.speech(chunk), size = this.pcm.length; this.voiced += heard; this.quiet = heard ? 0 : this.quiet + 1;
    if (this.quiet === 1 && this.voiced) this.pauses.push(quietest(this.pcm, before, size));
    // Una pausa corta cierra una frase ya larga; una de un segundo, cualquiera. El detector de voz puede no oír a
    // alguien lejos o con ruido: ese sonido igual se transcribe, cada 8 segundos.
    let end = 0;
    if (this.voiced && (this.quiet >= 2 || (this.quiet === 1 && this.voiced >= 2.5))) end = this.pauses.at(-1);
    else if (!this.voiced && size > 8 * RATE) end = size - RATE / 2;
    else if (size > 20 * RATE) end = quietest(this.pcm, size - 4 * RATE, size);
    if (end) return { words: this.cut(end), partial: '' };
    if (!this.live) return { words: [], partial: null };
    let text; if (this.session) text = engine.push(this.source, chunk)?.text;
    else if (this.voiced >= 0.8) { this.session = engine.guess(this.pcm, LANGS)?.lang || this.lang || 'es'; engine.start(this.source, this.session); text = engine.push(this.source, this.pcm)?.text; }
    return { words: [], partial: text ?? null };
  }
  cut(end) {
    const pcm = this.pcm.slice(0, end), start = this.at, inner = this.pauses.filter(at => at < end); this.pcm = this.pcm.slice(end); this.at += end; this.voiced = 0; this.quiet = 0; this.pauses = []; if (this.session) this.engine.close(this.source); this.session = '';
    if (!pcm.some(value => Math.abs(value) > 0.0005)) return [];
    // Si entre pausas cambió el idioma, cada parte va en el suyo; la que no se distingue queda con su vecina.
    const parts = []; let from = 0;
    for (const to of [...inner, pcm.length]) {
      const found = this.engine.guess(pcm.subarray(from, to), LANGS), sure = found && found.sure >= 0.7 ? found.lang : '', last = parts.at(-1);
      if (last && (!sure || !last.sure || last.sure === sure)) { last.to = to; last.sure ||= sure; } else parts.push({ from, to, sure }); from = to;
    }
    return parts.flatMap(part => { const offset = (start + part.from) / RATE, { lang, words } = this.engine.understand(pcm.slice(part.from, part.to), this.lang); if (words.length) this.lang = lang; return words.map(word => ({ ...word, start: word.start + offset, end: word.end + offset, lang })); });
  }
  finish() { return this.pcm.length ? this.cut(this.pcm.length) : []; }
}

class Engine {
  constructor(exports) { this.x = exports; this.sessions = new Map(); this.phrases = new Map(); this.texts = new Map(); this.file = 0; this.lid = 0; }
  static async load(folder) {
    const wasm = await WebAssembly.compile(fs.readFileSync(path.join(folder, 'tinyasr.wasm')));
    const { exports } = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } });
    const engine = new Engine(exports), read = name => zlib.gunzipSync(fs.readFileSync(path.join(folder, name)));
    engine.read = read;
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
  // ---- Idioma ----
  loadLid() {
    if (this.lid) return; const model = this.put(this.read('tinylid.bin.gz')), vad = this.put(this.read('silero_vad.onnx.gz')); this.lid = this.x.tinylid_load(model.at, model.size);
    const ok = this.lid && this.x.tinylid_set_vad(this.lid, vad.at, vad.size) === 0; this.free(model); this.free(vad); if (!ok) { this.lid = 0; throw new Error('No se pudo abrir el detector de idioma.'); }
  }
  // Segundos con voz (sin ruido, música ni silencio).
  speech(pcm) { return this.sound(pcm, (at, count) => { const out = this.x.tinyasr_alloc(count * 4); try { return Math.max(0, Number(this.x.tinylid_speech(this.lid, at, count, out))) / RATE; } finally { this.x.tinyasr_dealloc(out, count * 4); } }); }
  guess(pcm, langs) {
    const list = this.put(Buffer.from(langs + '\0')), out = this.put(new Uint8Array(32)), sure = this.put(new Uint8Array(4));
    try { return this.sound(pcm, (at, count) => this.x.tinylid_detect(this.lid, at, count, list.at, out.at, 32, sure.at)) === 1 ? { lang: this.text(out.at), sure: new DataView(this.x.memory.buffer).getFloat32(sure.at, true) } : null; } finally { this.free(list); this.free(out); this.free(sure); }
  }
  // Transcribe en el idioma detectado. Si no es seguro (un «ok», ruido, o portugués e italiano, tan parecidos al
  // español) prueba también con el anterior, o con español e inglés, y deja el que reconoció más.
  understand(pcm, last) {
    const found = this.guess(pcm, LANGS), odd = found && ['pt', 'it'].includes(found.lang) && found.lang !== last;
    const tries = found && found.sure >= (odd ? 0.9 : 0.8) ? [found.lang] : [...new Set([found?.lang, last, ...(last ? [] : ['es', 'en'])].filter(Boolean))];
    const results = tries.map(lang => ({ lang, words: this.whole(pcm, lang) })), size = item => item.words.reduce((sum, word) => sum + word.text.length, 0);
    return results.reduce((best, item) => (size(item) > size(best) * 1.15 ? item : best));
  }
  whole(pcm, code) { const file = this.lang(code, (lang, error, size) => this.x.tinyasr_file_new(this.models, lang, BEAM, error, size)); try { this.sound(pcm, (at, count) => this.x.tinyasr_file_push(file, at, count)); this.x.tinyasr_file_finish(file); return this.drain(file); } finally { this.x.tinyasr_file_free(file); } }
  auto(source, live) { this.loadLid(); this.phrases.set(source, new Phrases(this, source, live)); }
  // En vivo: una sesión por fuente (micrófono y audio del PC), así se sabe de qué lado se habló.
  start(source, code) { this.close(source); this.texts.set(source, []); this.sessions.set(source, this.lang(code, (lang, error, size) => this.x.tinyasr_session_new(this.models, lang, this.x.tinyasr_clock(), BEAM, 1, error, size))); }
  push(source, pcm) { const session = this.sessions.get(source); return session ? this.events(this.sound(pcm, (at, count) => this.x.tinyasr_session_push(session, at, count)), this.texts.get(source)) : null; }
  finish(source) { const session = this.sessions.get(source); if (!session) return null; const result = this.events(this.x.tinyasr_session_finish(session)); this.close(source); return result; }
  close(source) { const session = this.sessions.get(source); if (session) this.x.tinyasr_session_free(session); this.sessions.delete(source); }
  events(at, said = []) {
    const words = []; let partial = null;
    for (const event of JSON.parse(this.text(at) || '[]')) {
      if (event.type === 'commit') words.push(...event.words);
      else if (event.type === 'partial') partial = [...event.open, ...event.tail].map(word => word.text).join(' ');
    }
    // text: todo lo dicho en la sesión, para el texto provisorio del modo automático.
    said.push(...words.map(word => word.text)); return { words, partial, text: [...said, partial || ''].join(' ').trim() };
  }
  // Archivo grabado: solo la pasada completa, por trozos.
  fileStart(code) { this.fileStop(); this.file = this.lang(code, (lang, error, size) => this.x.tinyasr_file_new(this.models, lang, BEAM, error, size)); }
  fileStop() { if (this.file) this.x.tinyasr_file_free(this.file); this.file = 0; }
  drain(file = this.file) { const words = []; for (let at; (at = this.x.tinyasr_file_next(file));) words.push(...JSON.parse(this.text(at))); return words; }
  filePush(pcm) { this.sound(pcm, (at, count) => this.x.tinyasr_file_push(this.file, at, count)); return this.drain(); }
  fileAuto(pcm) { const phrases = this.phrases.get('file'), words = []; if (!phrases) return this.filePush(pcm); for (let at = 0; at < pcm.length; at += RATE / 2) words.push(...phrases.push(pcm.subarray(at, at + RATE / 2)).words); return words; }
  fileEnd() { this.x.tinyasr_file_finish(this.file); const words = this.drain(); this.fileStop(); return words; }
}

if (process.parentPort) {
  const port = process.parentPort; let ready = null;
  const work = async message => {
    if (message.t === 'load') { ready = Engine.load(message.folder); await ready; return port.postMessage({ t: 'ready' }); }
    const engine = await ready; if (!engine) return;
    if (message.t === 'start') { for (const source of message.sources) if (message.lang === 'auto') engine.auto(source, true); else engine.start(source, message.lang); }
    else if (message.t === 'audio') { const pcm = new Float32Array(message.pcm), phrases = engine.phrases.get(message.source), result = phrases ? phrases.push(pcm) : engine.push(message.source, pcm); if (result) port.postMessage({ t: 'words', source: message.source, words: result.words, partial: result.partial, seconds: pcm.length / 16000 }); }
    else if (message.t === 'stop') { for (const [source, phrases] of engine.phrases) port.postMessage({ t: 'words', source, words: phrases.finish(), partial: '', seconds: 0 }); for (const source of [...engine.sessions.keys()]) port.postMessage({ t: 'words', source, words: engine.finish(source).words, partial: '', seconds: 0 }); port.postMessage({ t: 'stopped' }); }
    else if (message.t === 'file-start') { if (message.lang === 'auto') engine.auto('file', false); else engine.fileStart(message.lang); }
    else if (message.t === 'file') port.postMessage({ t: 'file', ref: message.ref, words: engine.fileAuto(new Float32Array(message.pcm)) });
    else if (message.t === 'file-end') port.postMessage({ t: 'file', ref: message.ref, words: engine.phrases.has('file') ? engine.phrases.get('file').finish() : engine.fileEnd() });
  };
  let queue = Promise.resolve();
  port.on('message', ({ data }) => { queue = queue.then(() => work(data)).catch(error => port.postMessage({ t: 'error', message: error.message })); });
}
module.exports = { Engine };
