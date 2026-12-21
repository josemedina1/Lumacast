const test = require('node:test');
const assert = require('node:assert/strict');
const { fileName, checkImage, FORMATS } = require('../src/screen-capture');

test('nombre de la captura con fecha y hora, sin caracteres prohibidos', () => {
  assert.equal(fileName('png', new Date(2026, 11, 21, 9, 5, 7)), 'Captura 2026-12-21 09.05.07.png');
  assert.doesNotMatch(fileName('jpg'), /[:\\/*?"<>|]/);
});

test('solo se guardan imágenes del formato elegido', () => {
  assert.deepEqual(Object.keys(FORMATS), ['png', 'jpg', 'webp']);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]);
  assert.equal(checkImage('png', png).length, 6);
  assert.throws(() => checkImage('jpg', png), /no es válida/);
  assert.throws(() => checkImage('exe', png), /Formato no válido/);
  assert.throws(() => checkImage('png', 'texto'), /no es válida/);
  assert.equal(checkImage('webp', new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])).length, 12);
});
