const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { VoiceTool, addWords, toText, readSummary, clock } = require('../src/voice');
const word = (text, start, end = start + 0.3) => ({ text, start, end });
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-voz-'));

test('los archivos de TinyASR son los oficiales', () => {
  const folder = path.join(__dirname, '..', 'vendor', 'tinyasr'), notes = fs.readFileSync(path.join(folder, 'LEEME.md'), 'utf8');
  for (const name of ['tinyasr.wasm', 'en-es-it-pt.tzf.gz', 'silero_vad.onnx.gz']) assert.ok(notes.includes(crypto.createHash('sha256').update(fs.readFileSync(path.join(folder, name))).digest('hex')), name);
});
test('arma párrafos por pausa y por quién habla', () => {
  const list = [], open = {};
  assert.deepEqual(addWords(list, open, 'mic', [word('Hola', 0), word('a', 0.4), word('todos.', 0.6)]), [0]);
  assert.deepEqual(addWords(list, open, 'pc', [word('Buenas.', 1.2)]), [1]);
  assert.deepEqual(addWords(list, open, 'mic', [word('Partamos.', 1.8)]), [2]);
  assert.deepEqual(addWords(list, open, 'mic', [word('Otro', 9), word('tema', 9.4)]), [3]);
  assert.deepEqual(list.map(item => item.source + ':' + item.text), ['mic:Hola a todos.', 'pc:Buenas.', 'mic:Partamos.', 'mic:Otro tema']);
  assert.match(toText({ title: 'Prueba', started: 0, segments: list }), /\[00:01\] Reunión: Buenas\.\r\n\[00:01\] Yo: Partamos\./); assert.equal(clock(3723), '1:02:03');
});
test('el resumen se valida antes de mostrarse', () => {
  assert.deepEqual(readSummary('ok {"resumen":"Se revisó.","acuerdos":["A",3],"tareas":null}'), { resumen: 'Se revisó.', acuerdos: ['A'], tareas: [] });
  assert.throws(() => readSummary('nada'), /resumen válido/);
});
test('ciclo completo, guardado y cierre inesperado del motor', async () => {
  const folder = temp(), log = []; let child;
  const spawn = () => { child = new EventEmitter(); child.kill = () => log.push('kill'); child.postMessage = message => { log.push(message.t); setImmediate(() => {
    if (message.t === 'load') child.emit('message', { t: 'ready' });
    if (message.t === 'audio') child.emit('message', { t: 'words', source: message.source, words: [word('Hola.', 1)], partial: 'qué', seconds: 0.5 });
    if (message.t === 'stop') child.emit('message', { t: 'stopped' }); }); }; return child; };
  const tool = new VoiceTool({ folder, models: 'x', spawn, changed: () => {}, ai: async ({ user }) => ({ text: JSON.stringify({ resumen: user.includes('Hola') ? 'Saludo' : '' }) }) }), pcm = () => new Float32Array(8000).buffer;
  await assert.rejects(tool.start({ lang: 'xx', sources: ['mic'] }), /idioma/); await assert.rejects(tool.start({ lang: 'es', sources: [] }), /fuente/);
  await tool.start({ lang: 'es', sources: ['mic'] }); tool.audio('pc', pcm()); tool.audio('mic', new ArrayBuffer(3)); tool.audio('mic', pcm()); tool.pause(true); tool.audio('mic', pcm()); tool.pause(false);
  await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(log.filter(item => item === 'audio').length, 1); assert.equal(tool.partial.mic, 'qué');
  const { current, list } = await tool.stop(); assert.equal(current.segments[0].text, 'Hola.'); assert.equal(list.length, 1); assert.equal(tool.child, null);
  assert.throws(() => tool.show('../../settings'), /no válida/); await assert.rejects(tool.summarize(current.id), /poco texto/);
  assert.equal(tool.rename(current.id, 'Ventas').list[0].title, 'Ventas'); assert.equal(tool.remove(current.id).list.length, 0);
  await tool.start({ lang: 'es', sources: ['mic'] }); tool.audio('mic', pcm()); await new Promise(resolve => setTimeout(resolve, 20)); child.emit('exit'); assert.equal(tool.phase, 'idle'); assert.equal(tool.list().length, 1);
  fs.rmSync(folder, { recursive: true });
});
test('detecta el idioma de cada frase y la transcribe en él', async () => {
  const { Engine } = require('../src/voice-engine'), folder = path.join(__dirname, '..', 'vendor', 'tinyasr'), engine = await Engine.load(folder); engine.loadLid();
  // Con reconocimiento simulado: 1 s en español, pausa, 1 s en inglés, pausa. El corte y las horas son los reales.
  const tone = new Float32Array(8000).map((_, i) => 0.2 * Math.sin(i / 9)), hush = new Float32Array(8000).fill(0.001), heard = [];
  engine.speech = pcm => (pcm.some(value => value > 0.1) ? pcm.length / 16000 : 0); engine.guess = () => ({ lang: heard.length ? 'en' : 'es', sure: 0.95 });
  engine.whole = (pcm, lang) => { heard.push(lang); return [{ text: lang, start: 0.1, end: 0.4 }]; }; engine.auto('file', false);
  const words = [tone, tone, hush, hush, tone, tone, hush, hush, hush].flatMap(part => engine.fileAuto(part)).concat(engine.phrases.get('file').finish());
  assert.deepEqual(words.slice(0, 2).map(word => word.lang), ['es', 'en']); assert.ok(words[1].start >= 1 && words[1].start < 2.2, String(words[1].start));
  const list = []; addWords(list, {}, 'mic', [{ ...word('Hola.', 0), lang: 'es' }, { ...word('Thanks.', 0.5), lang: 'en' }]); assert.deepEqual(list.map(item => item.lang), ['es', 'en']);
});
