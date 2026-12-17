const { app, BrowserWindow, ipcMain, desktopCapturer, session, Menu, powerSaveBlocker, screen, shell, net, powerMonitor, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Signaling } = require('./signaling');
const config = require('./config');
const { configureReceiverStartup } = require('./startup');
const { WindowsCatalog, windowHandle, sameWindow } = require('./windows-catalog');
const windowsCatalog = new WindowsCatalog();
let listedWindows = new Map();
const { createTray } = require('./tray');
const { Updater, UpdateWatcher } = require('./updater');
let updater = null, updateWatcher = null;
const { TransmissionBadge } = require('./transmission-badge');
let transmissionBadge = null;
const { FloatingWidget } = require('./floating-widget');
const { NetworkMonitor, WeatherService } = require('./widget-services');
const { OpenWeatherClient, KeyStore, safeUrl: openWeatherUrl } = require('./openweather');
let widget = null, networkMonitor = null, weather = null, openWeather = null;
let sending = false, latestUpdate = null, widgetMode = false;
let tray = null;
let quitting = false;
let returnToTray = false;
let activePresentation = false;
function showWindow(explicit = true) {
  if (!win || win.isDestroyed()) return;
  hideWidget();
  if (explicit) { returnToTray = false; widgetMode = false; }
  win.setSkipTaskbar(false);
  if (win.isMinimized()) win.restore();
  if (config.getConfiguration().isReceiver) win.setFullScreen(true);
  win.show(); win.focus();
}
function hideWindow() {
  if (!win || win.isDestroyed() || !tray || tray.isDestroyed()) return;
  returnToTray = true;
  win.hide(); win.setSkipTaskbar(true);
}

// ---- Barra flotante (al minimizar) ----
function widgetState() { return { role: config.getConfiguration().isReceiver ? 'receiver' : 'sender', sending, update: latestUpdate }; }
function pushWidgetState() { widget?.update(widgetState()); }
function setSending(value) { if (sending !== value) { sending = value; pushWidgetState(); } }
function showWidget() {
  updateWatcher?.poke('barra');
  if (!widget) return;
  widget.show();
  if (testMode) {
    // Datos fijos en pruebas: sin PowerShell ni consultas a Internet.
    widget.update({ network: { kind: 'wifi', signal: 92, ping: 4, down: 1.24, up: 0.08 }, weather: { ok: true, provider: 'OpenWeather', url: 'https://openweathermap.org/city/3875139', temperature: 21, feelsLike: 20, humidity: 40, wind: { speed: 9, direction: 'SO' }, text: 'Despejado', icon: 'sun', city: 'Santiago', source: 'gps' } });
    return;
  }
  const settings = config.getConfiguration();
  networkMonitor.start(!settings.isReceiver && settings.receiverHost ? settings.receiverHost : '');
  weather.start();
}
// El receptor vuelve a segundo plano al terminar una presentación: si estaba en la barra, la muestra.
function backToBackground() { hideWindow(); if (widgetMode) showWidget(); }
function hideWidget() { widget?.hide(); networkMonitor?.stop(); weather?.stop(); }
function minimizeToWidget() {
  if (!win || win.isDestroyed()) return;
  widgetMode = true;
  if (config.getConfiguration().isReceiver) hideWindow();
  else { win.hide(); win.setSkipTaskbar(true); }
  showWidget();
}
// Versión nueva publicada en GitHub (o null): marca el menú Configuración y la barra flotante.
function setLatestUpdate(latest) {
  latestUpdate = latest || null;
  pushWidgetState();
  sendToApp(latestUpdate ? { type: 'update-available', latest: latestUpdate } : { type: 'update-none' });
}
function sendToApp(message) { if (win && !win.isDestroyed()) win.webContents.send('session-event', message); }
function widgetCommand(command) {
  if (command === 'menu') showWindow();
  else if (command === 'transmit' || command === 'switch' || command === 'updates') { showWindow(); sendToApp({ type: 'widget-command', command }); }
  else if (command === 'stop') sendToApp({ type: 'widget-command', command });
  else if (command === 'theme') sendToApp({ type: 'widget-command', command });
  // Atribución del clima (obligatoria en el plan gratuito de OpenWeather): abre su sitio en el navegador.
  else if (command === 'weather-source') void shell.openExternal(weather?.last?.provider === 'OpenWeather' ? openWeatherUrl(weather.last.url) : 'https://open-meteo.com/');
  else throw new Error('Herramienta no válida.');
  return true;
}

let win;
let selectedSource = null;
let selectedAudio = false;
let blocker = null;
const entry = pathToFileURL(path.join(__dirname, 'index.html')).href;
const signaling = new Signaling(message => {
  if (message.type === 'disconnected') { setSending(false); transmissionBadge?.stop(); activePresentation = false; if (returnToTray && signaling.role === 'receiver') backToBackground(); }
  if (win && !win.isDestroyed()) win.webContents.send('session-event', message);
});
const testMode = app.commandLine.hasSwitch('tsg-test');
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');
const ownsInstance = testMode || app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();
app.on('second-instance', (_event, args = []) => {
  if (!args.includes('--background') && !args.includes('--receiver')) showWindow();
});
function releaseBlocker() {
  if (blocker !== null && powerSaveBlocker.isStarted(blocker)) powerSaveBlocker.stop(blocker);
  blocker = null;
}
async function stop() {
  setSending(false);
  transmissionBadge?.stop();
  activePresentation = false;
  selectedSource = null;
  releaseBlocker();
  await signaling.stop();
}
function handle(name, handler) {
  ipcMain.handle(name, (event, ...args) => {
    if (event.sender !== win?.webContents || event.senderFrame?.url !== entry) throw new Error('Origen no autorizado.');
    return handler(...args);
  });
}
app.whenReady().then(() => {
  if (!ownsInstance) return;
  config.configureStore(path.join(app.getPath('userData'), 'settings.json'));
  Menu.setApplicationMenu(null);
  transmissionBadge = new TransmissionBadge();
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const screenRequest = selectedSource !== null && signaling.role === 'sender' &&
      (permission === 'display-capture' || (permission === 'media' && Array.isArray(details.mediaTypes) && (details.mediaTypes.length === 0 || (selectedAudio && details.mediaTypes.every(type=>type==='audio')))));
    callback(contents === win?.webContents && details.requestingUrl === entry && (permission === 'fullscreen' || screenRequest));
  });
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) => {
    return contents === win?.webContents && (permission === 'fullscreen' || (permission === 'display-capture' && selectedSource !== null));
  });
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const id = selectedSource;
    const audio = selectedAudio && request.audioRequested;
    selectedSource = null; selectedAudio = false;
    if (request.frame?.url !== entry || !id || signaling.role !== 'sender') return callback({});
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
      const source = sources.find(item => item.id === id);
      callback(source ? { video: source, ...(audio ? {audio:'loopback'} : {}) } : {});
    } catch { callback({}); }
  });
  handle('configuration', () => ({ ...config.getConfiguration(), version: app.getVersion() }));
  handle('save-configuration', async input => {
    if (signaling.socket) throw new Error('Detén la transmisión antes de cambiar la configuración.');
    config.validateSettings(input);
    await stop();
    const settings = config.saveSettings(input);
    const startup = configureReceiverStartup(app, process.env, settings.isReceiver && settings.autoStartReceiver);
    if (!settings.isReceiver) win.setFullScreen(false);
    return { ...settings, startup };
  });
  handle('sources', async () => {
    const primaryId = String(screen.getPrimaryDisplay().id), ownId = win.getMediaSourceId();
    const [sources,native] = await Promise.all([
      desktopCapturer.getSources({types:['screen','window'],thumbnailSize:{width:240,height:135}}),
      // Límite de espera: una ventana colgada no debe retrasar la apertura del selector.
      Promise.race([windowsCatalog.list(),new Promise((_,reject)=>setTimeout(()=>reject(Error('timeout')),2500))]).catch(()=>{if(!win.isDestroyed())win.webContents.send('session-event',{type:'source-warning',message:'No se pudieron consultar las ventanas minimizadas de Windows. Las demás fuentes siguen disponibles.'});return [];})
    ]);
    listedWindows = new Map(native.map(window=>[window.hwnd,window]));
    const excluded = id => id===ownId || sameWindow(id,ownId) || id===transmissionBadge?.sourceId || sameWindow(id,transmissionBadge?.sourceId);
    const result = sources.filter(source=>!excluded(source.id)).map(source=>({
      id:source.id,name:source.name,type:source.id.startsWith('screen:')?'screen':'window',displayId:source.display_id,
      isPrimary:source.display_id===primaryId,thumbnail:source.thumbnail.isEmpty()?'':source.thumbnail.toDataURL(),minimized:listedWindows.get(windowHandle(source.id))?.minimized||false
    }));
    for(const window of native){
      const id='window:'+window.hwnd+':0';
      if(window.minimized&&!excluded(id)&&!result.some(source=>sameWindow(source.id,id)))result.push({id,name:window.name,type:'window',displayId:'',isPrimary:false,thumbnail:'',minimized:true});
    }
    return result;
  });
  handle('select-source', async (id, audio = false) => {
    if (sameWindow(id,transmissionBadge?.sourceId) || sameWindow(id,win.getMediaSourceId()) || typeof id!=='string' || !/^(screen|window):/.test(id) || signaling.role!=='sender')throw new Error('Fuente no válida.');
    const socket=signaling.socket;
    const expected=listedWindows.get(windowHandle(id));
    let restored=false;
    const tryRestore=async()=>{try{restored=await windowsCatalog.restore(id,expected?.pid);}catch(error){if(expected)throw error;}};
    // Una ventana que ya estaba visible al listar no necesita otra consulta a Windows.
    if(windowHandle(id)&&(!expected||expected.minimized))await tryRestore();
    const find=async()=>{
      if(signaling.role!=='sender'||signaling.socket!==socket)throw new Error('La transmisión se detuvo.');
      const sources=await desktopCapturer.getSources({types:['screen','window'],thumbnailSize:{width:0,height:0}});
      return sources.find(source=>source.id===id||sameWindow(source.id,id));
    };
    let source=await find();
    // Si se minimizó después de listarla, se restaura ahora.
    if(!source&&windowHandle(id)&&!restored&&expected&&!expected.minimized)await tryRestore();
    for(let attempt=0;!source&&restored&&attempt<40;attempt++){
      await new Promise(resolve=>setTimeout(resolve,50));
      source=await find();
    }
    if(!source)throw new Error('La pantalla o ventana seleccionada ya no está disponible.');
    if(signaling.role!=='sender'||signaling.socket!==socket)throw new Error('La transmisión se detuvo.');
    selectedSource=source.id;selectedAudio=audio===true;
  });
  handle('display-settings', () => shell.openExternal('ms-settings:display'));
  // Clima: la clave solo entra (se cifra y guarda); nunca se devuelve a la ventana.
  const weatherStatus = () => ({ configured: !!openWeather?.configured, usage: openWeather?.usage(), last: weather?.last ? { provider: weather.last.provider, ok: weather.last.ok, temperature: weather.last.temperature, text: weather.last.text, city: weather.last.city, note: weather.last.note } : null, error: weather?.providerError || '' });
  handle('weather-settings', () => weatherStatus());
  handle('weather-key-save', async key => { openWeather.keyStore.set(key); await weather.reload(); return weatherStatus(); });
  handle('weather-key-clear', async () => { openWeather.keyStore.clear(); await weather.reload(); return weatherStatus(); });
  handle('weather-open', () => shell.openExternal('https://openweathermap.org/'));
  handle('update-check', async () => { const result = await updater.check(); setLatestUpdate(result.available ? result.latest : null); return result; });
  handle('update-install', async () => {
    if (signaling.role === 'sender' && signaling.socket) throw new Error('Detén la transmisión antes de actualizar.');
    if (activePresentation) throw new Error('Espera a que termine la transmisión recibida antes de actualizar.');
    await updater.download(progress => { if (win && !win.isDestroyed()) win.webContents.send('session-event', { type: 'update-progress', ...progress }); });
    const result = updater.install();
    if (!result.dryRun) {
      // Libera la app para que el instalador reemplace sus archivos; el instalador la vuelve a abrir.
      setTimeout(() => { quitting = true; app.quit(); }, 400);
    }
    return { ...result, version: updater.downloaded.latest };
  });
  handle('host', async () => {
    const settings = config.getConfiguration();
    if (!settings.isReceiver) throw new Error('Configura este equipo como receptor para recibir transmisiones.');
    const result = await signaling.host();
    if (win.isVisible()) win.setFullScreen(true);
    releaseBlocker();
    blocker = powerSaveBlocker.start('prevent-display-sleep');
    return { ...result, startup: configureReceiverStartup(app, process.env, settings.autoStartReceiver !== false) };
  });
  handle('transmission-started', () => {
    if (config.getConfiguration().isReceiver || signaling.role !== 'sender' || !signaling.socket) return;
    transmissionBadge.start();
    setSending(true);
  });
  handle('presentation-started', () => {
    if (!config.getConfiguration().isReceiver || signaling.role !== 'receiver' || !signaling.socket) return;
    if (!activePresentation) { activePresentation = true; showWindow(false); }
  });
  handle('connect', () => {
    const configuration = config.getConfiguration();
    if (configuration.needsSetup) throw new Error('Completa la configuración inicial.');
    if (configuration.isReceiver) throw new Error('Este equipo está configurado como receptor.');
    return signaling.connect(configuration.receiverHost);
  });
  handle('disconnect-peer', () => {
    activePresentation = false;
    signaling.disconnectPeer();
    if (returnToTray && config.getConfiguration().isReceiver) backToBackground();
  });
  handle('signal', message => signaling.send(message));
  handle('audio', data => signaling.sendAudio(data));
  handle('frame', data => signaling.sendFrame(data));
  handle('stop', stop);
  handle('fullscreen', () => { win.setFullScreen(!win.isFullScreen()); return win.isFullScreen(); });
  handle('window-action', action => {
    if (action === 'minimize') win.minimize();
    else if (action === 'maximize') {
      if (win.isFullScreen()) { win.setFullScreen(false); win.unmaximize(); }
      else if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    } else if (action === 'close') { win.close(); return null; }
    else throw new Error('Acción de ventana no válida.');
    return { expanded: win.isMaximized() || win.isFullScreen() };
  });
  const initial = config.getConfiguration();
  if (!initial.isReceiver) windowsCatalog.warm();
  // En pruebas se puede apuntar a un servidor local y evitar ejecutar el instalador.
  const testUpdates = testMode && process.env.LUMACAST_UPDATE_API;
  updater = new Updater({
    fetch: (url, options) => net.fetch(url, options), currentVersion: app.getVersion(),
    ...(testUpdates ? { api: process.env.LUMACAST_UPDATE_API, manifest: process.env.LUMACAST_UPDATE_MANIFEST || null, downloadPrefix: process.env.LUMACAST_UPDATE_PREFIX } : {}),
    dryRun: testMode && process.env.LUMACAST_UPDATE_DRY_RUN === '1'
  });
  // Detección automática: al iniciar, luego cada minuto y además al volver de suspensión, al
  // desbloquear la sesión, al abrir la ventana o al mostrar la barra flotante. Así el punto rojo
  // aparece en cuanto GitHub publica la versión. Solo avisa; nunca instala sin confirmar.
  const interval = testMode && Number(process.env.LUMACAST_UPDATE_INTERVAL) > 0 ? Number(process.env.LUMACAST_UPDATE_INTERVAL) : 60 * 1000;
  updateWatcher = new UpdateWatcher({
    interval, minGap: testMode ? 200 : 15 * 1000,
    check: () => updater.busy ? Promise.resolve(null) : updater.check(),
    onResult: result => { if (result) setLatestUpdate(result.available ? result.latest : null); }
  });
  const startupUpdateCheck = () => {
    if (testMode && !testUpdates) return;
    updateWatcher.start(testMode ? 300 : 4000);
    const poke = reason => () => updateWatcher.poke(reason);
    powerMonitor.on('resume', poke('reanudar'));
    powerMonitor.on('unlock-screen', poke('desbloquear'));
    win.on('focus', poke('ventana'));
    win.on('show', poke('ventana'));
  };
  const startHidden = !initial.needsSetup && initial.isReceiver && (app.commandLine.hasSwitch('background') || app.commandLine.hasSwitch('receiver'));
  returnToTray = startHidden;
  const workArea = screen.getPrimaryDisplay().workArea;
  const initialWidth = Math.min(1080, workArea.width - 24);
  const initialHeight = Math.min(740, workArea.height - 24);
  win = new BrowserWindow({
    show: false,
    title: `LumaCast ${app.getVersion()}`, icon: path.join(__dirname, 'icon.ico'), width: initialWidth, height: initialHeight, minWidth: Math.min(640, initialWidth), minHeight: Math.min(420, initialHeight),
    backgroundColor: '#101722', frame: false,
    minimizable: true, maximizable: true, closable: true, resizable: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  widget = new FloatingWidget({ getState: widgetState, onCommand: widgetCommand, positionFile: path.join(app.getPath('userData'), 'widget-position.json') });
  // Pruebas: acceso a la barra para fijar el fondo adaptativo sin depender del escritorio real.
  if (testMode) global.lumaTestWidget = widget;
  tray = createTray(path.join(__dirname, 'icon.ico'), { open: () => showWindow(), hide: minimizeToWidget, resetWidget: () => widget.resetPosition(), quit: () => { quitting = true; app.quit(); } });
  win.once('ready-to-show', () => { if (startHidden) win.setSkipTaskbar(true); else showWindow(); });
  // La X no cierra LumaCast: sigue funcionando en la barra flotante. Para salir de verdad:
  // icono junto al reloj > clic derecho > Cerrar LumaCast.
  win.on('close', event => {
    if (quitting || !tray || tray.isDestroyed()) return;
    event.preventDefault();
    minimizeToWidget();
  });
  networkMonitor = new NetworkMonitor(network => widget.update({ network }));
  // Clave de OpenWeather cifrada con Windows en la carpeta de datos de este equipo (nunca en el repositorio).
  openWeather = new OpenWeatherClient({
    fetch: (url, options) => net.fetch(url, options),
    keyStore: new KeyStore({ file: path.join(app.getPath('userData'), 'openweather.key'), crypto: safeStorage }),
    stateFile: path.join(app.getPath('userData'), 'openweather-cache.json')
  });
  // Restos de la versión con Meteored (0.21.x): su clave y su caché ya no se usan.
  for (const name of ['meteored.key', 'meteored-cache.json']) fs.rm(path.join(app.getPath('userData'), name), { force: true }, () => {});
  weather = new WeatherService({ fetch: (url, options) => net.fetch(url, options), provider: openWeather, onUpdate: data => widget.update({ weather: data }) });
  // Al minimizar, LumaCast se convierte en la barra flotante sobre la barra de tareas.
  win.on('minimize', minimizeToWidget);
  win.on('restore', hideWidget);
  win.on('show', hideWidget);
  function fitWorkArea() {
    if (!win || win.isDestroyed() || win.isFullScreen() || win.isMaximized()) return;
    const bounds = win.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const width = Math.min(bounds.width, area.width); const height = Math.min(bounds.height, area.height);
    win.setMinimumSize(Math.min(640, area.width), Math.min(420, area.height));
    if (width !== bounds.width || height !== bounds.height) win.setBounds({width,height,x:Math.max(area.x,Math.min(bounds.x,area.x+area.width-width)),y:Math.max(area.y,Math.min(bounds.y,area.y+area.height-height))});
  }
  win.on('move', fitWorkArea);
  screen.on('display-metrics-changed', fitWorkArea);
  function sendWindowState() {
    if (!win.isDestroyed()) win.webContents.send('window-state', { expanded: win.isMaximized() || win.isFullScreen() });
  }
  for (const name of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore']) win.on(name, sendWindowState);
  win.webContents.on('did-finish-load', sendWindowState);
  win.webContents.once('did-finish-load', startupUpdateCheck);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.webContents.on('did-start-loading', () => { void stop(); });
  win.webContents.on('render-process-gone', () => { void stop(); });
  win.on('closed', () => { void stop(); });
  win.loadFile(path.join(__dirname, 'index.html'));
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { quitting = true; widget?.dispose(); updateWatcher?.stop(); networkMonitor?.stop(); weather?.stop(); windowsCatalog.close(); transmissionBadge?.dispose(); if (tray && !tray.isDestroyed()) tray.destroy(); releaseBlocker(); void signaling.stop(); });
