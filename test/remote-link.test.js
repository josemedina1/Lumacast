// Conexión remota: identidad, ID automática, activación de TI y llamada con aceptación.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { RemoteLink, pairCode, formatId, parseId, loadIdentity } = require('../src/remote-link');
const startHub = require('./remote-hub.cjs');
const newKey = () => crypto.generateKeyPairSync('ed25519').privateKey;
const next = (link, type) => new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('sin ' + type)), 3000); const read = message => { if (message.t === type) { clearTimeout(timer); link.off('message', read); resolve(message); } }; link.on('message', read); });
async function join(hub, key = newKey()) { const link = new RemoteLink({ key, server: hub.url }).start(); await once(link, 'state'); return link; }
const signature = data => ({ type: 'offer', sdp: data });

test('formato de la ID y código de verificación', () => {
  assert.equal(formatId('123456789'), '123 456 789'); assert.equal(parseId(' 123 456-789 '), '123456789'); assert.equal(parseId('12345'), null);
  assert.match(pairCode('a'), /^\d{4}$/); assert.equal(pairCode('x'), pairCode('x')); assert.notEqual(pairCode('x'), pairCode('y'));
});
test('la identidad se conserva cifrada y se crea si falta', () => {
  const fs = require('node:fs'), path = require('node:path'), dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lc-id-'));
  const safe = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(text).reverse(), decryptString: data => Buffer.from(data).reverse().toString() };
  const file = path.join(dir, 'remoto.id'), one = loadIdentity(file, safe), two = loadIdentity(file, safe);
  assert.ok(one.equals(two)); fs.rmSync(dir, { recursive: true });
});
test('ID propia y estable, TI con código, y nada pasa sin aceptar', async () => {
  const hub = await startHub({ CODIGO_TI: 'codigo-de-prueba' }), key = newKey(), links = [];
  try {
    const host = await join(hub, key), tech = await join(hub), other = await join(hub); links.push(host, tech, other);
    assert.match(host.id, /^\d{9}$/); assert.notEqual(host.id, tech.id);
    // Sin activar como TI no se puede llamar.
    let reply = next(tech, 'call-failed'); tech.send({ t: 'call', to: tech.id, name: 'Ana', ref: 1 }); assert.match((await reply).error, /este mismo equipo/);
    // Cualquier equipo puede llamar a otro; allá se ve que no es de TI.
    const plain = next(host, 'ring'); other.send({ t: 'call', to: host.id, name: 'Beto', ref: 9 }); const free = await plain; assert.equal(free.tech, false); assert.equal(free.name, 'Beto');
    const dropped = next(other, 'ended'); host.send({ t: 'answer', sid: free.sid, ok: false, reason: 'rejected' }); assert.equal((await dropped).reason, 'rejected');
    reply = next(tech, 'tech'); tech.send({ t: 'tech', code: 'malo' }); assert.equal((await reply).ok, false); assert.equal(tech.tech, false);
    reply = next(tech, 'tech'); tech.send({ t: 'tech', code: 'codigo-de-prueba' }); assert.equal((await reply).ok, true); assert.equal(tech.tech, true);
    reply = next(tech, 'call-failed'); tech.send({ t: 'call', to: '100000001', ref: 2 }); assert.match((await reply).error, /no está en línea/);
    reply = next(tech, 'status'); tech.send({ t: 'status', ids: [host.id, '100000001'] }); assert.deepEqual((await reply).online, [host.id]);
    // Llamada: el equipo suena con el nombre; antes de aceptar no se pasa nada, y un tercero no puede entrar.
    const ring = next(host, 'ring'); tech.send({ t: 'call', to: host.id, name: 'Ana\u0007 TI', ref: 3 });
    const { sid, name, from, tech: isTech } = await ring; assert.equal(isTech, true); assert.equal(name, 'Ana  TI'); assert.equal(from, tech.id);
    let leaked = false; const spy = message => { if (message.t === 'signal' || message.t === 'go') leaked = true; }; host.on('message', spy); other.on('message', spy);
    tech.send({ t: 'signal', sid, data: signature('x') }); other.send({ t: 'answer', sid, ok: true, mode: 'control' }); tech.send({ t: 'answer', sid, ok: true, mode: 'control' });
    await new Promise(resolve => setTimeout(resolve, 150)); assert.equal(leaked, false); host.off('message', spy);
    const go = next(tech, 'go'); host.send({ t: 'answer', sid, ok: true, mode: 'view' }); assert.equal((await go).mode, 'view');
    const signal = next(tech, 'signal'); host.send({ t: 'signal', sid, data: signature('hola') }); assert.equal((await signal).data.sdp, 'hola');
    other.send({ t: 'end', sid }); const ended = next(host, 'ended'); tech.send({ t: 'end', sid }); assert.equal((await ended).reason, 'ended');
    // Rechazo.
    const again = next(host, 'ring'); tech.send({ t: 'call', to: host.id, name: 'Ana', ref: 4 }); const second = await again;
    const rejected = next(tech, 'ended'); host.send({ t: 'answer', sid: second.sid, ok: false, reason: 'rejected' }); assert.equal((await rejected).reason, 'rejected');
    // Al volver a conectarse conserva su ID.
    const id = host.id; host.stop(); const back = await join(hub, key); links.push(back); assert.equal(back.id, id);
  } finally { for (const link of links) link.stop(); hub.close(); }
});
test('sin código configurado nadie puede ser TI, y los intentos están limitados', async () => {
  const closed = await startHub({}), a = await join(closed);
  let reply = next(a, 'tech'); a.send({ t: 'tech', code: '' }); assert.match((await reply).error, /aún no tiene/); a.stop(); closed.close();
  const hub = await startHub({ CODIGO_TI: 'z' }), b = await join(hub);
  for (let i = 0; i < 8; i++) { reply = next(b, 'tech'); b.send({ t: 'tech', code: 'no' }); await reply; }
  reply = next(b, 'tech'); b.send({ t: 'tech', code: 'z' }); assert.match((await reply).error, /Demasiados intentos/); b.stop(); hub.close();
});
