const { Tray, Menu } = require('electron');
function createTray(icon, { open, hide, resetWidget, features, quit, widgetVisible = () => true }) {
  const tray = new Tray(icon);
  // Sin barra flotante en este equipo (Funciones visibles) no se ofrecen sus opciones.
  const build = () => tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir LumaCast', click: open },
    ...(widgetVisible() ? [{ label: 'Mostrar la barra flotante', click: hide }, { label: 'Restablecer posición de la barra', click: resetWidget }] : []),
    { type: 'separator' },
    { label: 'Funciones visibles…', click: features },
    { label: 'Cerrar LumaCast', click: quit }
  ]));
  tray.refreshMenu = () => { build(); tray.setToolTip(widgetVisible() ? 'LumaCast · Sigue funcionando en la barra flotante' : 'LumaCast'); };
  tray.refreshMenu();
  tray.on('double-click', open);
  return tray;
}
module.exports = { createTray };
