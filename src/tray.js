const { Tray, Menu } = require('electron');
function createTray(icon, { open, hide, resetWidget, quit }) {
  const tray = new Tray(icon);
  tray.setToolTip('LumaCast · Sigue funcionando en la barra flotante');
  const menu = Menu.buildFromTemplate([
    { label: 'Abrir LumaCast', click: open },
    { label: 'Mostrar la barra flotante', click: hide },
    { label: 'Restablecer posición de la barra', click: resetWidget },
    { type: 'separator' },
    { label: 'Cerrar LumaCast', click: quit }
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', open);
  return tray;
}
module.exports = { createTray };
