const test = require('node:test');
const assert = require('node:assert/strict');
const { dockBounds, normalize, nameOf } = require('../src/desktop-dock');

test('el dock queda centrado en el borde elegido, dentro del área de trabajo', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const bottom = dockBounds(area, 'bottom', 5);
  assert.equal(bottom.y + bottom.height, 1040); assert.equal(bottom.x + bottom.width / 2, 960);
  assert.equal(dockBounds(area, 'top', 5).y, 0);
  const left = dockBounds(area, 'left', 5); assert.equal(left.x, 0); assert.ok(left.height > left.width);
  const right = dockBounds(area, 'right', 5); assert.equal(right.x + right.width, 1920);
  assert.ok(dockBounds(area, 'bottom', 200).width <= 1920 - 24, 'no se sale de la pantalla');
});

test('configuración del dock: apagado por defecto y datos limpios', () => {
  assert.deepEqual(normalize(null), { enabled: false, edge: 'bottom', autoHide: false, seeded: false, items: [] });
  const data = normalize({ enabled: true, edge: 'diagonal', items: [{ path: 'C:\\A\\Word.lnk' }, { path: 'c:\\a\\word.lnk' }, { path: 'relativo.exe' }, null] });
  assert.equal(data.edge, 'bottom');
  assert.equal(data.items.length, 1, 'sin repetidos ni rutas relativas');
  assert.equal(data.items[0].name, 'Word');
  assert.equal(nameOf('C:\\Users\\x\\Documentos'), 'Documentos');
  assert.equal(nameOf('C:\\x\\Informe final.pdf'), 'Informe final.pdf');
});
