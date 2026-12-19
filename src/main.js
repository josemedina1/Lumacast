const { app, BrowserWindow, ipcMain, desktopCapturer, session, Menu, powerSaveBlocker, screen, shell, net, powerMonitor, safeStorage, Notification, clipboard } = require('electron');
const osUpdates = require('./os-updates');
const repairs = require('./repairs');
const drivers = require('./drivers');
const diagnostics = require('./diagnostics');
const ai = require('./ai');
const fs = require('node:fs');
const vpn = require('./vpn');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Signaling } = require('./signaling');
const config = require('./config');
const { configureReceiverStartup, configureAppStartup } = require('./startup');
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
const internet = require('./internet');
const { OpenWeatherClient, KeyStore, safeUrl: openWeatherUrl } = require('./openweather');
let widget = null, networkMonitor = null, weather = null, openWeather = null;
// Internet y conexiones: test de velocidad y monitor de estabilidad (solo con su sección abierta).
let speedTest = null, stability = null, internetWatching = false, lastNetwork = null;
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
function widgetState() { return { role: config.getConfiguration().isReceiver ? 'receiver' : 'sender', sending, update: latestUpdate, vpn: !!vpnConnection().connected, vpnBusy: vpnBusy?.kind || '' }; }
function pushWidgetState() { widget?.update(widgetState()); }
function setSending(value) {
  if (sending === value) return;
  sending = value; pushWidgetState();
  if (value && win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(false);
}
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
// Destinos del monitor de estabilidad: internet siempre; con la VPN conectada, también su servidor
// (configurado por Soporte TI en este equipo, nunca en el repositorio).
function internetTargets() {
  const targets = [{ id: 'internet', ...internet.INTERNET_TARGET }];
  const config = vpnStore().get();
  if (vpnConnection().connected && config.server) targets.push({ id: 'vpn', host: config.server, port: config.port || 443, label: 'VPN · ' + (config.name || 'Empresa') });
  return targets;
}
function hideWidget() { widget?.hide(); if (!internetWatching) networkMonitor?.stop(); weather?.stop(); }
// ---- Mini chat de la burbuja flotante (mismo historial que el chat de Inicio) ----
const widgetChat = {
  async send(input) {
    const text = String(input?.text || '').trim().slice(0, 2000);
    if (!text) throw new Error('Escribe un mensaje.');
    const chats = aiChatsLoad();
    const id = /^[0-9a-f-]{36}$/.test(String(input?.id || '')) ? String(input.id) : require('node:crypto').randomUUID();
    const saved = chats.find(chat => chat.id === id);
    const messages = [...(saved?.messages || []), { role: 'user', content: text, meta: '' }];
    const result = await aiAsk(messages.map(({ role, content }) => ({ role, content: content.slice(0, 4000) })).slice(-16));
    const meta = result.model + (result.steps.length ? ' · usó ' + result.steps.map(step => step.tool.replace(/_/g, ' ')).join(', ') : '');
    messages.push({ role: 'assistant', content: result.text.slice(0, 8000), meta: meta.slice(0, 200) });
    aiChatsSave([...aiChatsLoad().filter(chat => chat.id !== id), { id, title: saved?.title || text.replace(/\s+/g, ' ').slice(0, 60), updated: Date.now(), messages: messages.slice(-80) }]);
    return { id, text: result.text, steps: result.steps.map(step => ({ tool: step.tool, ui: step.ui })) };
  },
  list: () => aiChatList(),
  get: id => aiChatsLoad().find(chat => chat.id === String(id)) || null,
  repair(ids) {
    const list = repairs.validRepairs(ids);
    if (!list.length) throw new Error('Reparación no válida.');
    if (!updatesClient?.available) throw new Error('El servicio de LumaCast no está activo: actívalo en Diagnóstico del PC.');
    updatesClient.send({ cmd: 'repair', ids: list });
    return true;
  },
  open(value) {
    const [page, chat] = String(value).split(':');
    if (page !== 'ai' && !ai.TOOL_PAGES[page]) throw new Error('Módulo desconocido.');
    showWindow();
    setTimeout(() => sendToApp({ type: 'ai-open', page, chat: /^[0-9a-f-]{36}$/.test(chat || '') ? chat : '' }), 250);
    return true;
  }
};
// Sin uso del equipo (mouse ni teclado) por 30 minutos: LumaCast se va solo a la esquina inferior
// izquierda (la ventana pasa a la burbuja flotante y esta vuelve a su lugar). No interrumpe una
// transmisión ni el modo receptor.
const PC_IDLE_SECONDS = 30 * 60;
let idleHandled = false;
function startIdleWatch() {
  const limit = testMode && Number(process.env.LUMACAST_PC_IDLE_SECONDS) > 0 ? Number(process.env.LUMACAST_PC_IDLE_SECONDS) : PC_IDLE_SECONDS;
  const timer = setInterval(() => {
    const idle = testMode && process.env.LUMACAST_PC_IDLE_FAKE ? Number(process.env.LUMACAST_PC_IDLE_FAKE) : powerMonitor.getSystemIdleTime();
    if (idle < limit) { idleHandled = false; return; }
    if (idleHandled || sending || config.getConfiguration().isReceiver || !win || win.isDestroyed()) return;
    idleHandled = true;
    if (win.isVisible()) minimizeToWidget();
    setTimeout(() => widget?.goHome(), 900);
  }, testMode ? 1000 : 30000);
  timer.unref?.();
}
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
// ---- Herramienta VPN con FortiClient VPN (ver src/vpn.js) ----
const powershellExe = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
// FortiClient VPN instalado: versión, nombres de las conexiones (sin usuarios ni claves) y el nombre
// de su adaptador de red, para saber si está conectado.
function fortiClientStatus() {
  if (process.platform !== 'win32') return Promise.resolve({ installed: false, profiles: [], adapter: '' });
  const script = "$ErrorActionPreference='SilentlyContinue';" +
    "$app=Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object { $_.DisplayName -like 'FortiClient*' } | Select-Object -First 1;" +
    "$tunnels=@(Get-ChildItem 'HKLM:\\SOFTWARE\\Fortinet\\FortiClient\\Sslvpn\\Tunnels' | ForEach-Object { [pscustomobject]@{ name=$_.PSChildName; server=[string](Get-ItemProperty -LiteralPath $_.PSPath).Server } });" +
    "$adapter=Get-NetAdapter -IncludeHidden | Where-Object { $_.InterfaceDescription -like 'Fortinet SSL VPN*' } | Select-Object -First 1;" +
    "[pscustomobject]@{ name=$app.DisplayName; version=$app.DisplayVersion; folder=$app.InstallLocation; profiles=$tunnels; adapter=$adapter.Name } | ConvertTo-Json -Compress";
  return new Promise(resolve => {
    require('node:child_process').execFile(powershellExe(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20000 }, (error, stdout) => {
      let data = {}; try { data = JSON.parse(String(stdout || '{}')); } catch {}
      const folder = data.folder || 'C:\\Program Files\\Fortinet\\FortiClient\\';
      const executable = path.join(folder, 'FortiClient.exe');
      const installed = !!data.name && fs.existsSync(executable);
      // Conexiones ya creadas en FortiClient (nombre y servidor): sirven para proponer los datos en la tuerca.
      const tunnels = (Array.isArray(data.profiles) ? data.profiles : data.profiles ? [data.profiles] : []).filter(item => typeof item?.name === 'string').slice(0, 20).map(item => ({ name: item.name, server: typeof item.server === 'string' ? item.server : '' }));
      const cliExe = path.join(folder, 'FortiVPN.exe');
      const version = data.version || '';
      resolve({ installed, name: data.name || '', version, executable: installed ? executable : '', profiles: tunnels.map(item => item.name), tunnels, adapter: typeof data.adapter === 'string' ? data.adapter : '', cli: installed && vpn.cliSupported(version) && fs.existsSync(cliExe), cliExe });
    });
  });
}
// Script compartido con el instalador (src/native/forticlient-setup.ps1). Instalar o actualizar
// abre la confirmación de administrador de Windows; puede tardar varios minutos (descarga).
function fortiClientSetup(mode) {
  const script = path.join(__dirname, 'native', 'forticlient-setup.ps1').replace('app.asar', 'app.asar.unpacked');
  return new Promise(resolve => {
    require('node:child_process').execFile(powershellExe(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Mode', mode], { windowsHide: true, timeout: 25 * 60 * 1000 }, (error, stdout) => {
      const line = String(stdout || '').trim().split(/\r?\n/).filter(item => item.startsWith('{')).pop();
      try { resolve(JSON.parse(line)); } catch { resolve({ ok: false, error: error?.killed ? 'La instalación de FortiClient tardó demasiado.' : 'FortiClient no respondió.' }); }
    });
  });
}
// Tres formas de conectar, para probar cuál funciona mejor en la empresa (todas desde LumaCast):
//   'cli'         Opción 1: servicio de FortiClient con su comando oficial (FortiClient 7.4.6+).
//   'auto'        Opción 2: LumaCast maneja FortiClient en segundo plano (src/native/forticlient-auto.ps1).
//   'openconnect' Opción 3: OpenConnect con el servicio de Windows «LumaCast VPN».
const VPN_METHODS = ['cli', 'auto', 'openconnect'];
let vpnConfigStore, vpnCredentialStore, vpnClient = null, fortiCache = null, serviceCache = null, vpnSince = 0, vpnLastKey = '', vpnTimer = 0;
let vpnBusy = null; // { method, step } mientras se conecta o desconecta
let vpnMethod = ''; // con qué opción se conectó (para desconectar con la misma)
const weatherPlaceFile = () => path.join(app.getPath('userData'), 'weather-place.json');
const vpnStore = () => (vpnConfigStore ||= new vpn.VpnConfigStore(path.join(app.getPath('userData'), 'vpn.json')));
const vpnCredentials = () => (vpnCredentialStore ||= new vpn.CredentialStore({ file: path.join(app.getPath('userData'), 'vpn-credentials.bin'), crypto: safeStorage }));
const unpacked = file => file.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
// Archivos del servicio LumaCast VPN: en el instalador van en resources/vpn; en desarrollo, en vendor/.
function vpnFiles() {
  const base = app.isPackaged ? path.join(process.resourcesPath, 'vpn') : path.join(__dirname, '..', 'vendor');
  return {
    script: unpacked(path.join(__dirname, 'native', 'vpn-service-setup.ps1')),
    serviceExe: app.isPackaged ? path.join(base, 'LumaCastVpnService.exe') : path.join(base, 'vpn-service', 'LumaCastVpnService.exe'),
    openConnectDir: path.join(base, 'openconnect')
  };
}
function vpnConnection() {
  const status = vpnClient?.status;
  if (status?.state === 'connected') return { connected: true, ip: status.ip || '', since: status.since || '', via: 'openconnect' };
  const state = vpn.adapterState(require('node:os').networkInterfaces(), fortiCache?.adapter);
  if (state.connected && !vpnSince) vpnSince = Date.now();
  if (!state.connected) vpnSince = 0;
  return { ...state, since: vpnSince ? new Date(vpnSince).toISOString() : '', via: state.connected ? 'forticlient' : '' };
}
// Estado para el panel VPN: FortiClient, el servicio LumaCast VPN, la conexión y si está conectada.
async function vpnState(refresh = false) {
  if (refresh || !fortiCache) fortiCache = await fortiClientStatus();
  if (refresh || !serviceCache) serviceCache = process.platform === 'win32' ? await vpn.runServiceSetup('status', { script: vpnFiles().script }) : { installed: false };
  const config = vpnStore().get(), connection = vpnConnection();
  if (!connection.connected && !vpnBusy) vpnMethod = '';
  return {
    forti: fortiCache, config, applied: config.configured && fortiCache.profiles.includes(config.name), connection,
    service: { installed: !!serviceCache?.installed, running: !!serviceCache?.running, version: serviceCache?.version || '', outdated: serviceOutdated(), available: !!vpnClient?.available, configured: !!vpnClient?.status?.configured, state: vpnClient?.status?.state || '' },
    savedUser: vpnCredentials().username(), busy: vpnBusy, method: vpnMethod || (connection.via === 'openconnect' ? 'openconnect' : '')
  };
}
// El servicio instalado es más antiguo que el que trae esta versión de LumaCast (se actualiza solo).
const serviceOutdated = () => !!serviceCache?.installed && vpn.compareVersions(String(serviceCache.version || '0').split('.').slice(0, 3).join('.'), vpn.SERVICE_VERSION) < 0;
const pushVpn = async () => { trackVpnProgress(); pushWidgetState(); sendToApp({ type: 'vpn-state', state: await vpnState() }); };
// Porcentaje de la conexión (o desconexión), uno solo para el panel VPN y la burbuja de la barra
// flotante: sube con los pasos reales (hitos) y avanza suave entre uno y otro sin llegar solo a 100.
const VPN_MILESTONES = {
  connect: [[/certificado del firewall/i, 8], [/Preparando/i, 14], [/Abriendo FortiClient/i, 24], [/Reiniciando/i, 30], [/bienvenida/i, 38], [/credenciales/i, 52], [/Conectando con FortiClient/i, 68], [/Aceptando el certificado/i, 84]],
  disconnect: [[/Cerrando/i, 12], [/Desconectando/i, 40]]
};
const vpnProgress = { kind: '', shown: 0, target: 0, last: -1, timer: null };
function trackVpnProgress() {
  const kind = vpnBusy?.kind || '';
  if (kind !== vpnProgress.kind) {
    clearInterval(vpnProgress.timer);
    Object.assign(vpnProgress, { kind, shown: 0, target: kind ? 4 : 0, last: -1, timer: kind ? setInterval(tickVpnProgress, 150) : null });
    if (!kind) widget?.update({ vpnProgress: 0 });
  }
  if (kind) for (const [pattern, value] of VPN_MILESTONES[kind]) if (pattern.test(vpnBusy.step || '')) vpnProgress.target = Math.max(vpnProgress.target, value);
}
function tickVpnProgress() {
  const p = vpnProgress, cap = Math.min(p.target + 12, 96);
  p.shown += p.shown < p.target ? (p.target - p.shown) * 0.22 : Math.max(0, cap - p.shown) * 0.02;
  const value = Math.round(p.shown);
  if (value === p.last) return;
  p.last = value;
  widget?.update({ vpnProgress: value });
  sendToApp({ type: 'vpn-progress', kind: p.kind, value });
}
// ---- Actualizaciones S.O (servicio «LumaCast Actualizaciones») ----
let updatesClient = null, updatesSetup = null, updatesPhase = '';
// «Arregla todo» y TPM: el mismo servicio ejecuta las reparaciones y avisa su avance.
let repairStatus = null, tpmStatus = null, repairWasBusy = false;
// Controladores y diagnóstico (mismo servicio).
let driverStatus = null, diagStatus = null, devicesList = null, driverWasBusy = false, diagWasBusy = false;
const windows11 = () => Number(require('node:os').release().split('.')[2] || 0) >= 22000;
function driversState() { return { job: driverStatus, devices: devicesList && drivers.groupDevices(devicesList.devices), os: devicesList?.os || '' }; }
function diagState() { return { ...(diagStatus || {}), diagnosis: diagStatus?.report ? diagnostics.diagnose(diagStatus.report) : null, report: undefined }; }
// Esperas del agente de IA: diagnóstico y reparaciones pedidas por la IA.
const diagWaiters = [], repairWaiters = [];
// ---- Acciones de la IA sobre el equipo ----
// Revisiones (solo leen) en el contexto del usuario con scripts fijos de PowerShell; los arreglos que
// necesitan administrador los hace el servicio de LumaCast (acciones fijas, ver AiActions.cs).
const AI_READ = {
  ver_procesos: "$cores=(Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors; $c=Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.Name -notin '_Total','Idle' -and $_.IDProcess -gt 4 } | Sort-Object PercentProcessorTime -Descending | Select-Object -First 8; $m=Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 8; $os=Get-CimInstance Win32_OperatingSystem; @{ cpu_total=[math]::Round((Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average); por_procesador=@($c | ForEach-Object { @{ nombre=($_.Name -replace '#\\d+$',''); pid=$_.IDProcess; cpu=[math]::Round($_.PercentProcessorTime/$cores,1) } }); por_memoria=@($m | ForEach-Object { @{ nombre=$_.ProcessName; pid=$_.Id; mb=[math]::Round($_.WorkingSet64/1MB); ventana=$_.MainWindowTitle } }); ram_libre_gb=[math]::Round($os.FreePhysicalMemory/1MB,1); ram_total_gb=[math]::Round($os.TotalVisibleMemorySize/1MB,1) }",
  ver_red: "$a=@(Get-NetIPConfiguration | Where-Object { $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 4); $w=(netsh wlan show interfaces) -join \"`n\"; $ssid=[regex]::Match($w,'(?m)^\\s*SSID\\s*:\\s*(.+)$').Groups[1].Value.Trim(); $sig=[regex]::Match($w,'(?m)^\\s*(Signal|Se.al)\\s*:\\s*(\\d+)').Groups[2].Value; $gw=@($a | ForEach-Object { $_.IPv4DefaultGateway.NextHop } | Where-Object { $_ })[0]; $ping=@{}; foreach ($h in @($gw,'1.1.1.1')) { if ($h) { $r=Test-Connection -ComputerName $h -Count 2 -ErrorAction SilentlyContinue; $ping[$h]=if ($r) { [math]::Round(($r | Measure-Object ResponseTime -Average).Average) } else { 'sin respuesta' } } }; $dns=$false; try { $dns=[bool](Resolve-DnsName www.microsoft.com -QuickTimeout -ErrorAction Stop) } catch {}; @{ adaptadores=@($a | ForEach-Object { @{ nombre=$_.InterfaceAlias; descripcion=$_.NetAdapter.InterfaceDescription; ip=($_.IPv4Address.IPAddress -join ','); puerta=[string]$_.IPv4DefaultGateway.NextHop; dns=($_.DNSServer.ServerAddresses -join ',') } }); wifi=@{ red=$ssid; senal_pct=$sig }; ping_ms=$ping; dns_funciona=$dns }",
  ver_impresoras: "$p=@(Get-CimInstance Win32_Printer); @{ servicio=[string](Get-Service Spooler).Status; impresoras=@($p | ForEach-Object { $j=@(Get-PrintJob -PrinterName $_.Name -ErrorAction SilentlyContinue); @{ nombre=$_.Name; predeterminada=$_.Default; sin_conexion=$_.WorkOffline; estado=@{1='otro';2='desconocido';3='lista';4='imprimiendo';5='calentando';6='detenida';7='sin conexión'}[[int]$_.PrinterStatus]; error=[string]$_.DetectedErrorState; trabajos=$j.Count; trabajos_con_error=@($j | Where-Object { [string]$_.JobStatus -match 'Error|Blocked' }).Count } }) }",
  ver_sonido: "@{ servicios=@{ Audiosrv=[string](Get-Service Audiosrv).Status; AudioEndpointBuilder=[string](Get-Service AudioEndpointBuilder).Status }; tarjetas=@(Get-CimInstance Win32_SoundDevice | ForEach-Object { @{ nombre=$_.Name; estado=$_.Status } }); salidas=@(Get-PnpDevice -Class AudioEndpoint -ErrorAction SilentlyContinue | ForEach-Object { @{ nombre=$_.FriendlyName; estado=[string]$_.Status } }) }",
  ver_espacio: "$t=0; foreach ($f in @($env:TEMP)) { $t+=(Get-ChildItem $f -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum }; @{ discos=@(Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Fixed' } | ForEach-Object { @{ unidad=[string]$_.DriveLetter; libre_gb=[math]::Round($_.SizeRemaining/1GB,1); total_gb=[math]::Round($_.Size/1GB,1) } }); temporales_mb=[math]::Round($t/1MB) }",
  ver_errores_recientes: "$ev=@(Get-WinEvent -FilterHashtable @{ LogName='System','Application'; Level=1,2; StartTime=(Get-Date).AddHours(-48) } -MaxEvents 300 -ErrorAction SilentlyContinue); @{ total=$ev.Count; grupos=@($ev | Group-Object ProviderName,Id | Sort-Object Count -Descending | Select-Object -First 10 | ForEach-Object { $f=$_.Group[0]; $m=([string]$f.Message -split \"`n\")[0]; if ($m.Length -gt 180) { $m=$m.Substring(0,180) }; @{ origen=$f.ProviderName; id=$f.Id; veces=$_.Count; ultimo=$f.TimeCreated.ToString('yyyy-MM-dd HH:mm'); mensaje=$m.Trim() } }) }",
  ver_programas_inicio: "@{ programas=@(Get-CimInstance Win32_StartupCommand | Select-Object -First 30 | ForEach-Object { @{ nombre=$_.Name; ubicacion=$_.Location } }) }"
};
function aiPowerShell(body, timeout = 45000) {
  // Dentro de & { } para que también un if/else al final se pueda pasar a JSON.
  const script = "$ErrorActionPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; & { " + body + " } | ConvertTo-Json -Depth 5 -Compress";
  return new Promise(resolve => {
    require('node:child_process').execFile(powershellExe(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      const text = String(stdout || '').trim(); const start = text.lastIndexOf('\n{');
      try { resolve(JSON.parse(start >= 0 ? text.slice(start + 1) : text)); } catch { resolve({ error: error?.killed ? 'La revisión tardó demasiado.' : 'No se pudo leer esa información del equipo.' }); }
    });
  });
}
// Una consulta a la IA elegida (chat de Inicio y mini chat de la burbuja). Sin modelo elegido usa
// Gemini de LumaCast, que funciona sin cuenta.
async function aiAsk(history) {
  aiSetup();
  const selected = aiPrefs().selected || { provider: 'lumacast', model: ai.PROVIDERS.lumacast.preferred?.[0] || 'gemini-flash-lite-latest' };
  await aiCompanyLoad(); if (selected?.provider === 'local') await aiLocalCheck();
  if (!selected || !aiConnected(selected.provider)) throw new Error(selected?.provider === 'local' ? 'La IA local no está funcionando: ábrela de nuevo (Ollama).' : 'Elige un modelo de IA.');
  const budget = aiUsage.summary().budget[selected.provider];
  if (selected.provider === 'lumacast' && budget?.reached) throw new Error(`Llegaste al tope ${budget.day.used >= budget.day.limit ? 'diario' : 'semanal'} de Gemini en este equipo. Se restablece ${budget.day.used >= budget.day.limit ? 'mañana a las 00:00' : 'el lunes a las 00:00'}.`);
  if (!history.length || history[history.length - 1].role !== 'user') throw new Error('Escribe un mensaje.');
  const models = aiModels[selected.provider]?.models;
  const useTools = models ? models.find(model => model.id === selected.model)?.tools !== false : true;
  const result = await ai.runAgent({ provider: selected.provider, key: aiKey(selected.provider), model: selected.model, history, fetch: net.fetch.bind(net), usage: aiUsage, runTool: aiTool, useTools });
  return { ...result, model: selected.model, usage: aiUsage.summary() };
}
// ---- OneDrive (módulo «OneDrive y autoguardado») ----
const ONEDRIVE_EXE = "$exe=@(\"$env:LOCALAPPDATA\\Microsoft\\OneDrive\\OneDrive.exe\",\"$env:ProgramFiles\\Microsoft OneDrive\\OneDrive.exe\",\"${env:ProgramFiles(x86)}\\Microsoft OneDrive\\OneDrive.exe\") | Where-Object { Test-Path $_ } | Select-Object -First 1; ";
function onedriveStatus() {
  return aiPowerShell(ONEDRIVE_EXE + "$p=@(Get-Process OneDrive -ErrorAction SilentlyContinue); $acc=@(Get-ChildItem 'HKCU:\\Software\\Microsoft\\OneDrive\\Accounts' -ErrorAction SilentlyContinue | ForEach-Object { $v=Get-ItemProperty $_.PSPath; if ($v.UserFolder) { @{ tipo=$(if ($_.PSChildName -like 'Business*') { 'trabajo' } else { 'personal' }); carpeta=[string]$v.UserFolder } } }); @{ instalado=[bool]$exe; abierto=($p.Count -gt 0); cuentas=$acc }", 20000);
}
// Reinicio de OneDrive como indica Microsoft: se cierra con /shutdown y se vuelve a abrir.
async function onedriveRestart() {
  const data = await aiPowerShell(ONEDRIVE_EXE + "if (-not $exe) { @{ ok=$false; message='OneDrive no está instalado en este equipo.' } } else { if (Get-Process OneDrive -ErrorAction SilentlyContinue) { & $exe /shutdown; for ($i=0; $i -lt 30 -and (Get-Process OneDrive -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 } }; Start-Process -FilePath $exe -ArgumentList '/background'; Start-Sleep -Seconds 4; $ok=[bool](Get-Process OneDrive -ErrorAction SilentlyContinue); @{ ok=$ok; message=$(if ($ok) { 'OneDrive se reinició y vuelve a sincronizar.' } else { 'OneDrive no volvió a abrir.' }) } }", 60000);
  return { ok: !!data.ok, message: data.message || data.error || 'No se pudo reiniciar OneDrive.' };
}
const aiActionWaiters = new Map();
// ¿Puede el servicio hacer arreglos de la IA? Activo, versión 1.3.0 o más nueva y, en pruebas, solo
// el servicio de prueba (nunca el instalado de verdad).
async function aiServiceProblem() {
  if (testMode && !process.env.LUMACAST_UPDATES_PIPE) return 'El servicio de LumaCast no está activo (modo de prueba).';
  if (!updatesClient?.available) return 'El servicio de LumaCast no está activo: hay que activarlo en Diagnóstico del PC (una vez, como administrador).';
  try { if (!updatesSetup) await updatesState(false); } catch {}
  if (osUpdates.outdated(updatesSetup)) return 'El servicio de LumaCast debe actualizarse para que la IA pueda hacer arreglos: ábrelo en Diagnóstico del PC y presiona «Actualizar servicio».';
  return '';
}
async function aiServiceAction(action, extra = {}) {
  const problem = await aiServiceProblem();
  if (problem) return { ok: false, message: problem };
  const id = require('node:crypto').randomUUID();
  return new Promise(resolve => {
    const timer = setTimeout(() => { aiActionWaiters.delete(id); resolve({ ok: false, message: 'El servicio de LumaCast no respondió a tiempo.' }); }, 180000);
    aiActionWaiters.set(id, result => { clearTimeout(timer); aiActionWaiters.delete(id); resolve(result); });
    updatesClient.send({ cmd: 'ai-action', id, action, ...extra });
  });
}
// Registro de lo que hizo la IA en el equipo (fecha, acción y resultado), visible en Configuraciones.
const aiActionsFile = () => path.join(app.getPath('userData'), 'ai-acciones.json');
function aiActionsLog() { try { return JSON.parse(fs.readFileSync(aiActionsFile(), 'utf8')) || []; } catch { return []; } }
function aiActionRecord(entry) {
  const list = [...aiActionsLog(), { time: Date.now(), ...entry }].slice(-300);
  try { fs.writeFileSync(aiActionsFile(), JSON.stringify(list)); } catch {}
  sendToApp({ type: 'ai-action-done', entry: list[list.length - 1] });
}
async function aiFix(name, args) {
  let result;
  // Pruebas automáticas: los arreglos que no pasan por el servicio se simulan (nunca cambian el equipo).
  if (testMode && ['reconectar_wifi', 'reiniciar_explorador', 'reiniciar_onedrive', 'conectar_vpn', 'desconectar_vpn'].includes(name)) result = { ok: true, message: 'Simulado en modo de prueba: ' + name.replace(/_/g, ' ') + '.', ...(name === 'reiniciar_onedrive' ? { ui: { type: 'module', page: 'onedrive', title: 'OneDrive', text: 'Módulo OneDrive y autoguardado de LumaCast' } } : {}) };
  else if (name === 'renovar_ip') result = await aiServiceAction('renew-ip');
  else if (name === 'reiniciar_servicio') result = ai.SERVICES.includes(args?.servicio) ? await aiServiceAction('restart-service', { service: args.servicio }) : { ok: false, message: 'Servicio no permitido.' };
  else if (name === 'vaciar_cola_impresion') result = await aiServiceAction('clear-print-queue');
  else if (name === 'cerrar_programa') result = Number.isInteger(Number(args?.pid)) && Number(args.pid) > 4 && Number(args.pid) !== process.pid ? await aiServiceAction('kill-process', { pid: String(Number(args.pid)) }) : { ok: false, message: 'Programa no válido.' };
  else if (name === 'reconectar_wifi') {
    const data = await aiPowerShell("$w=(netsh wlan show interfaces) -join \"`n\"; $p=[regex]::Match($w,'(?m)^\\s*(Profile|Perfil)\\s*:\\s*(.+)$').Groups[2].Value.Trim(); if (-not $p) { @{ ok=$false; message='No hay una red Wi-Fi conectada.' } } else { netsh wlan disconnect | Out-Null; Start-Sleep -Seconds 2; netsh wlan connect name=\"$p\" | Out-Null; Start-Sleep -Seconds 6; $s=[regex]::Match(((netsh wlan show interfaces) -join \"`n\"),'(?m)^\\s*(State|Estado)\\s*:\\s*(.+)$').Groups[2].Value.Trim(); @{ ok=($s -match 'conect|connected'); message=('Wi-Fi «' + $p + '»: ' + $s) } }");
    result = { ok: !!data.ok, message: data.message || data.error || 'No se pudo reconectar el Wi-Fi.' };
  } else if (name === 'reiniciar_explorador') {
    const data = await aiPowerShell("Stop-Process -Name explorer -Force; Start-Sleep -Seconds 2; if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe; Start-Sleep -Seconds 2 }; @{ ok=[bool](Get-Process explorer -ErrorAction SilentlyContinue) }");
    result = { ok: !!data.ok, message: data.ok ? 'Se reinició el Explorador de Windows.' : 'No se pudo reiniciar el Explorador.' };
  } else if (name === 'reparacion_rapida') {
    const ids = (Array.isArray(args?.reparaciones) ? args.reparaciones : []).filter(id => ai.QUICK_REPAIRS.includes(id));
    if (!ids.length) result = { ok: false, message: 'Reparaciones no válidas.' };
    else if (await aiServiceProblem()) result = { ok: false, message: await aiServiceProblem() };
    else {
      const done = new Promise(resolve => { const timer = setTimeout(() => resolve(null), 300000); repairWaiters.push({ seen: false, resolve: status => { clearTimeout(timer); resolve(status); } }); });
      updatesClient.send({ cmd: 'repair', ids });
      const status = await done;
      const steps = Array.isArray(status?.steps) ? status.steps : [];
      result = { ok: !!status && !steps.some(step => step.state !== 'done'), message: status ? steps.map(step => (step.title || step.id) + ': ' + (step.state === 'done' ? 'listo' : 'con problemas') + (step.detail ? ' (' + String(step.detail).slice(0, 120) + ')' : '')).join(' · ') || 'Reparación terminada.' : 'La reparación sigue en curso; el avance se ve en Arregla todo.' };
    }
  }
  else if (name === 'reiniciar_onedrive') result = { ...(await onedriveRestart()), ui: { type: 'module', page: 'onedrive', title: 'OneDrive', text: 'Módulo OneDrive y autoguardado de LumaCast' } };
  else if (name === 'conectar_vpn' || name === 'desconectar_vpn') {
    try {
      if (name === 'desconectar_vpn') { await disconnectVpn(); result = { ok: !vpnConnection().connected, message: vpnConnection().connected ? 'La VPN sigue conectada.' : 'Se desconectó la VPN.' }; }
      else if (vpnConnection().connected) result = { ok: true, message: 'La VPN ya estaba conectada.' };
      else {
        const info = await connectVpn('auto', null);
        result = info.needsCredentials ? { ok: false, message: 'Para conectar la VPN falta tu usuario y contraseña: ingrésalos una vez en el módulo VPN de LumaCast.', ui: { type: 'module', page: 'vpn', title: 'VPN', text: 'Módulo VPN de LumaCast' } } : { ok: !!vpnConnection().connected, message: vpnConnection().connected ? 'La VPN quedó conectada.' : 'La VPN no se pudo conectar.' };
      }
    } catch (error) { result = { ok: false, message: error.message, ui: { type: 'module', page: 'vpn', title: 'VPN', text: 'Módulo VPN de LumaCast' } }; }
  }
  result = result || { ok: false, message: 'Acción desconocida.' };
  aiActionRecord({ tool: name, args: args || {}, ok: !!result.ok, message: result.message });
  const note = { text: (result.ok ? 'Hecho: ' : 'No resultó: ') + result.message, role: result.ok ? 'action' : 'error' };
  sendToApp({ type: 'ai-note', ...note }); widget?.chatNote(note);
  return { data: { resultado: result.ok ? 'ok' : 'error', detalle: result.message }, ...(result.ui ? { ui: result.ui } : {}) };
}

// ---- Asistente de IA ----
let aiKeys = null, aiUsage = null, aiModels = {};
function aiSetup() {
  if (aiKeys) return;
  aiKeys = new ai.AiKeys({ folder: app.getPath('userData'), crypto: safeStorage });
  aiUsage = new ai.UsageLog({ file: path.join(app.getPath('userData'), 'ai-usage.json') });
  // Pruebas: los proveedores apuntan a un servidor local de prueba (sin llamar a internet).
  const mock = process.env.LUMACAST_AI_MOCK || '';
  if (testMode && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(mock)) for (const info of Object.values(ai.PROVIDERS)) { info.base = mock; delete info.modelsUrl; delete info.chatPath; }
}
// Clave de empresa: una sola clave (p. ej. Gemini) para todos los usuarios de Windows del equipo,
// cifrada con DPAPI de equipo en ProgramData. Así cada usuario usa la IA sin tener cuenta propia.
const aiCompanyFile = () => (testMode ? path.join(app.getPath('userData'), 'ia-empresa.dat') : path.join(process.env.ProgramData || 'C:\\ProgramData', 'LumaCast', 'ia-empresa.dat'));
let aiCompany = null;
function aiDpapi(mode, input) {
  const script = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$s=[Console]::In.ReadToEnd().Trim();$scope=[Security.Cryptography.DataProtectionScope]::LocalMachine;" +
    (mode === 'protect' ? "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($s),$null,$scope))" : "[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($s),$null,$scope))");
  return new Promise((resolve, reject) => {
    const child = require('node:child_process').execFile(powershellExe(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 20000 }, (error, stdout) => (error ? reject(new Error('Windows no pudo cifrar la clave de empresa.')) : resolve(String(stdout).trim())));
    child.stdin.end(input);
  });
}
async function aiCompanyLoad() {
  if (aiCompany) return aiCompany;
  aiCompany = {};
  try { const data = fs.readFileSync(aiCompanyFile(), 'utf8').trim(); if (data) aiCompany = JSON.parse(await aiDpapi('unprotect', data)) || {}; } catch { aiCompany = {}; }
  return aiCompany;
}
async function aiCompanySave(next) {
  const file = aiCompanyFile();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!Object.keys(next).length) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, await aiDpapi('protect', JSON.stringify(next)));
  } catch (error) { throw new Error(/EPERM|EACCES/.test(error.code || '') ? 'La clave de empresa la guardó otro usuario de este equipo: solo esa persona o un administrador puede cambiarla.' : error.message); }
  aiCompany = next;
}
// Identificador anónimo de esta instalación (para el límite por equipo del servidor de Gemini).
function aiInstallId() {
  const file = path.join(app.getPath('userData'), 'ai-install.id');
  try { const id = fs.readFileSync(file, 'utf8').trim(); if (/^[0-9a-f-]{36}$/.test(id)) return id; } catch {}
  const id = require('node:crypto').randomUUID(); fs.writeFileSync(file, id); return id;
}
const aiKey = id => (ai.PROVIDERS[id]?.server ? aiInstallId() : aiKeys.get(id) || aiCompany?.[id] || null);
const aiConnected = id => !!ai.PROVIDERS[id]?.keyless ? (ai.PROVIDERS[id].server ? !!ai.PROVIDERS[id].base : id !== 'local' || aiLocal.running) : aiKeys.has(id) || !!aiCompany?.[id];
// IA local (Ollama): se detecta si está instalada y funcionando, y qué modelos tiene.
const aiLocal = { running: false, installed: false, models: [], pull: null };
async function aiLocalCheck() {
  const exe = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama app.exe');
  aiLocal.installed = fs.existsSync(exe) || fs.existsSync(path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'));
  try {
    const response = await net.fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1500) });
    const data = await response.json(); aiLocal.running = true; aiLocal.installed = true;
    aiLocal.models = (data.models || []).map(model => ({ id: model.name, size: model.size }));
  } catch { aiLocal.running = false; aiLocal.models = []; }
  return aiLocal;
}
const aiLocalModel = () => (require('node:os').totalmem() >= 12 * 1024 ** 3 ? { id: 'qwen3:4b', size: '2,5 GB' } : { id: 'qwen3:1.7b', size: '1,4 GB' });
const aiPrefsFile = () => path.join(app.getPath('userData'), 'ai.json');
// Conversaciones guardadas solo en este equipo, cifradas para el usuario de Windows (safeStorage).
const aiChatsFile = () => path.join(app.getPath('userData'), 'ai-chats.dat');
function aiChatsLoad() {
  try { const data = fs.readFileSync(aiChatsFile()); return JSON.parse(safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(data) : data.toString()).chats || []; } catch { return []; }
}
function aiChatsSave(chats) {
  const text = JSON.stringify({ chats: chats.sort((a, b) => b.updated - a.updated).slice(0, 40) });
  fs.writeFileSync(aiChatsFile(), safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : text);
}
const aiChatList = () => aiChatsLoad().map(({ id, title, updated, messages }) => ({ id, title, updated, count: messages.length }));
function aiPrefsSelect(provider, model) { fs.writeFileSync(aiPrefsFile(), JSON.stringify({ ...aiPrefs(), selected: { provider, model } })); }
function aiPrefs() { try { return JSON.parse(fs.readFileSync(aiPrefsFile(), 'utf8')) || {}; } catch { return {}; } }
async function aiState() {
  aiSetup(); await aiCompanyLoad(); await aiLocalCheck();
  const prefs = aiPrefs();
  return { providers: Object.entries(ai.PROVIDERS).filter(([, info]) => !info.server || info.base).map(([id, info]) => ({ id, name: info.name, connected: aiConnected(id), company: !!aiCompany[id] && !aiKeys.has(id), companyCapable: !!info.company, keyless: !!info.keyless, privacy: info.privacy, oauth: !!info.oauth, keyHint: info.keyHint })),
    local: { installed: aiLocal.installed, running: aiLocal.running, models: aiLocal.models, pull: aiLocal.pull, recommended: aiLocalModel(), ramGb: Math.round(require('node:os').totalmem() / 1024 ** 3) },
    selected: prefs.selected || null, usage: aiUsage.summary() };
}
async function aiListModels(id, refresh = false) {
  aiSetup();
  const cached = aiModels[id];
  if (!refresh && cached && Date.now() - cached.at < 24 * 3600 * 1000) return cached.models;
  await aiCompanyLoad();
  const info = ai.PROVIDERS[id]; if (!info) throw new Error('Proveedor de IA desconocido.');
  const key = info.keyless ? null : aiKey(id); if (!info.keyless && !key) throw new Error('Conecta ' + info.name + ' primero.');
  if (id === 'local') { await aiLocalCheck(); if (!aiLocal.running) throw new Error('La IA local no está funcionando.'); }
  const started = Date.now();
  const response = await net.fetch(info.modelsUrl || info.base + 'models', { headers: key ? { Authorization: 'Bearer ' + key } : {} });
  aiUsage.add({ provider: id, model: '—', action: 'lista de modelos', ok: response.ok, ms: Date.now() - started, input: 0, output: 0, status: response.status });
  if (response.status === 401 || response.status === 403) throw new Error(ai.PROVIDERS[id].name + ' rechazó la clave.');
  if (!response.ok) throw new Error('No se pudo leer la lista de modelos de ' + ai.PROVIDERS[id].name + '.');
  const models = ai.sortModels(id, ai.filterModels(id, await response.json()));
  aiModels[id] = { at: Date.now(), models };
  return models;
}
function diagSummary(report) {
  const result = report && diagnostics.diagnose(report);
  if (!result) return { sin_diagnostico: true, sugerencia: 'Usa hacer_diagnostico.' };
  return { resumen: result.title, fecha: diagStatus?.lastRun || '', areas: result.categories.map(cat => ({ area: cat.title, estado: cat.status, datos: Object.fromEntries(cat.facts.slice(0, 5)), hallazgos: cat.findings.filter(f => f.level !== 'ok').map(f => f.text) })) };
}
async function aiTool(name, args) {
  if (name === 'ver_onedrive') { const data = await onedriveStatus(); aiActionRecord({ tool: name, args: {}, ok: !data?.error, message: data?.error || 'Revisión' }); return { data }; }
  if (name === 'medir_velocidad') {
    if (speedTest.running) return { data: { error: 'Ya hay una prueba de velocidad en curso.' } };
    const data = await speedTest.run(progress => sendToApp({ type: 'internet-progress', progress })).catch(error => ({ error: error.message }));
    aiActionRecord({ tool: name, args: {}, ok: !data?.error, message: data?.error || 'Revisión' });
    return { data };
  }
  if (AI_READ[name]) { const data = await aiPowerShell(AI_READ[name]); aiActionRecord({ tool: name, args: {}, ok: !data?.error, message: data?.error || 'Revisión' }); return { data }; }
  if (ai.TOOL_LEVEL[name] === 'arreglar') return aiFix(name, args);
  if (name === 'ver_estado_equipo') return { data: diagSummary(diagStatus?.report) };
  if (name === 'hacer_diagnostico') {
    if (!updatesClient?.available) return { data: { error: 'El servicio de LumaCast no está activo; el usuario debe activarlo en Diagnóstico del PC.' } };
    const done = new Promise(resolve => { const timer = setTimeout(() => resolve(null), 200000); diagWaiters.push(report => { clearTimeout(timer); resolve(report); }); });
    updatesClient.send({ cmd: 'diag-run', full: false });
    sendToApp({ type: 'ai-note', text: 'Haciendo el diagnóstico rápido del PC (cerca de 1 minuto)…' });
    return { data: diagSummary(await done) };
  }
  if (name === 'ver_tpm') return { data: tpmStatus?.report ? (({ status, title, summary, problems }) => ({ status, title, summary, problemas: problems.map(p => p.title + ': ' + p.detail) }))(repairs.diagnoseTpm(tpmStatus.report)) : { sin_datos: true, sugerencia: 'Abre la herramienta TPM para revisarlo.' } };
  if (name === 'abrir_herramienta') {
    const page = String(args?.herramienta || '');
    if (!ai.TOOL_PAGES[page]) return { data: { error: 'Herramienta desconocida.' } };
    sendToApp({ type: 'ai-open', page });
    return { data: { abierta: ai.TOOL_PAGES[page] } };
  }
  if (name === 'proponer_reparacion') {
    const ids = repairs.validRepairs(args?.reparaciones);
    if (!ids.length) return { data: { error: 'Reparaciones no válidas.' } };
    return { data: { mostrado: true, nota: 'El usuario verá un botón para confirmar; no se ejecutó nada todavía.' }, ui: { type: 'repair', ids, titles: ids.map(id => repairs.REPAIRS.find(item => item.id === id)?.title || id), reason: String(args?.motivo || '').slice(0, 300) } };
  }
  return { data: { error: 'Herramienta desconocida.' } };
}
function notifyHidden(title, body) { if (!win?.isVisible() && Notification.isSupported()) new Notification({ title, body }).show(); }
function repairsState() { return { catalog: repairs.REPAIRS, repair: repairStatus, tpm: tpmStatus && { ...tpmStatus, diagnosis: tpmStatus.report ? repairs.diagnoseTpm(tpmStatus.report) : null } }; }
function updatesFiles() {
  return {
    script: unpacked(path.join(__dirname, 'native', 'updates-service-setup.ps1')),
    serviceExe: app.isPackaged ? path.join(process.resourcesPath, 'updates', 'LumaCastUpdatesService.exe') : path.join(__dirname, '..', 'vendor', 'updates-service', 'LumaCastUpdatesService.exe')
  };
}
async function updatesState(refresh = false) {
  if (process.platform !== 'win32') return { supported: false };
  // Pruebas: el servicio corre en modo consola en otra tubería (sin instalar nada en el equipo).
  if (testMode && process.env.LUMACAST_UPDATES_PIPE) updatesSetup = { ok: true, installed: true, running: true, version: osUpdates.SERVICE_VERSION };
  else if (refresh || !updatesSetup) updatesSetup = await osUpdates.runSetup('status', { script: updatesFiles().script });
  return { supported: true, service: { ...updatesSetup, outdated: osUpdates.outdated(updatesSetup) }, available: !!updatesClient?.available, status: updatesClient?.status || null };
}
function startOsUpdates() {
  if (process.platform !== 'win32') return;
  const pipe = testMode && /^[A-Za-z0-9]{1,40}$/.test(process.env.LUMACAST_UPDATES_PIPE || '') ? '\\\\.\\pipe\\' + process.env.LUMACAST_UPDATES_PIPE : osUpdates.PIPE;
  updatesClient = new vpn.ServiceClient({ pipe, retry: testMode ? 1000 : 5000 }).start();
  updatesClient.on('available', async () => { updatesClient.send({ cmd: 'repair-status' }); updatesClient.send({ cmd: 'drivers-status' }); sendToApp({ type: 'os-updates', state: await updatesState(true) }); });
  updatesClient.on('message', message => {
    if (message.type === 'repair') {
      if (repairWasBusy && !message.busy && !win?.isVisible() && Notification.isSupported()) new Notification({ title: 'LumaCast · Arregla todo', body: String(message.message || 'Reparación terminada.') }).show();
      repairWasBusy = !!message.busy; repairStatus = message; sendToApp({ type: 'repairs', state: repairsState() });
      // La IA espera el final de la reparación que pidió (después de verla en curso).
      for (const waiter of [...repairWaiters]) { if (message.busy) waiter.seen = true; else if (waiter.seen) { repairWaiters.splice(repairWaiters.indexOf(waiter), 1); waiter.resolve(message); } }
    } else if (message.type === 'tpm') { tpmStatus = message; sendToApp({ type: 'repairs', state: repairsState() }); }
    else if (message.type === 'driver') {
      if (driverWasBusy && !message.busy) notifyHidden('LumaCast · Controladores', String(message.message || 'Instalación terminada.'));
      driverWasBusy = !!message.busy; driverStatus = message; sendToApp({ type: 'drivers', state: driversState() });
    } else if (message.type === 'devices') {
      if (message.report) devicesList = { devices: Array.isArray(message.report.devices) ? message.report.devices : [message.report.devices].filter(Boolean), os: message.report.os };
      sendToApp({ type: 'drivers', state: driversState() });
    } else if (message.type === 'diag') {
      if (diagWasBusy && !message.busy && message.report) notifyHidden('LumaCast · Diagnóstico', diagnostics.diagnose(message.report)?.title || 'Diagnóstico terminado.');
      diagWasBusy = !!message.busy; diagStatus = message; sendToApp({ type: 'diag', state: diagState() });
      if (!message.busy && message.report) for (const waiter of diagWaiters.splice(0)) waiter(message.report);
    } else if (message.type === 'ai-action') aiActionWaiters.get(String(message.id))?.({ ok: !!message.ok, message: String(message.message || '') });
    else if (message.type === 'memory-test') sendToApp({ type: 'diag-memory', ok: !!message.ok, message: String(message.message || '') });
    else if (message.type === 'error') sendToApp({ type: 'os-updates-error', message: String(message.message || '') });
  });
  updatesClient.on('status', async status => {
    // Al terminar una instalación con la app cerrada o minimizada, un aviso de Windows.
    if (status.phase === 'done' && updatesPhase && updatesPhase !== 'done' && !win?.isVisible() && Notification.isSupported()) {
      new Notification({ title: 'LumaCast · Actualizaciones de Windows', body: status.rebootRequired ? 'Se instalaron las actualizaciones. Reinicia el equipo cuando puedas para terminar.' : 'Windows quedó actualizado.' }).show();
    }
    updatesPhase = status.phase;
    sendToApp({ type: 'os-updates', state: await updatesState() });
  });
}
// Cada 2 s se mira el adaptador de FortiClient (sin procesos extra) y se avisa al panel si cambia.
function startVpn() {
  if (process.platform !== 'win32') return;
  vpnClient = new vpn.ServiceClient().start();
  vpnClient.on('status', () => { void pushVpn(); });
  vpnClient.on('available', () => { void pushVpn(); });
  vpnTimer = setInterval(async () => {
    const connection = vpnConnection(), key = connection.connected + connection.ip;
    if (key === vpnLastKey) return;
    vpnLastKey = key;
    await pushVpn();
  }, 2000);
  void vpnState(true).catch(() => {});
}
// kind: 'connect' o 'disconnect' (la pantalla de carga y la burbuja VPN muestran cuál de las dos).
function vpnStep(method, step, kind = vpnBusy?.kind || 'connect') { vpnBusy = { method, step, kind }; void pushVpn(); }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
// Opción 1: comando oficial de FortiClient (FortiVPN.exe --cli), sin abrir su ventana.
async function connectWithCli(config, credentials) {
  if (!fortiCache?.cli) throw new Error('La opción 1 necesita FortiClient ' + vpn.CLI_MIN_VERSION + ' o superior; este equipo tiene ' + (fortiCache?.version || 'otra versión') + '. Prueba la opción 2 o la 3.');
  vpnStep('cli', 'Conectando con el servicio de FortiClient…');
  const run = await vpn.runCli(fortiCache.cliExe, vpn.cliArgs('connect', config.name, credentials), { timeout: 120000 });
  for (let i = 0; i < 30 && !vpnConnection().connected; i++) await wait(1000);
  if (vpnConnection().connected) return { ok: true };
  if (vpn.looksLikeAuthError(run.output)) return { ok: false, code: 'auth', error: 'Usuario o contraseña incorrectos.' };
  return { ok: false, error: run.timedOut ? 'FortiClient tardó demasiado en conectar.' : 'FortiClient no pudo conectar la VPN' + (run.output ? ': ' + run.output.split(/\r?\n/).filter(Boolean).pop().slice(0, 160) : '.') };
}
// Opción 2: FortiClient manejado en segundo plano; cada paso se muestra en el panel.
async function connectWithAuto(config, credentials) {
  if (!fortiCache?.installed) throw new Error('FortiClient VPN no está instalado en este equipo.');
  if (!fortiCache.profiles.includes(config.name)) throw new Error('La conexión «' + config.name + '» no está en FortiClient. Soporte TI: tuerca → Guardar y aplicar.');
  vpnStep('auto', 'Preparando FortiClient…');
  return vpn.runFortiAuto('connect', { script: unpacked(path.join(__dirname, 'native', 'forticlient-auto.ps1')), exe: fortiCache.executable, tunnel: config.name, credentials, onStep: step => vpnStep('auto', step) });
}
// Opción 3: OpenConnect con el servicio LumaCast VPN; el servicio informa cada cambio de estado.
// Instala, actualiza o configura el servicio LumaCast VPN si hace falta (Windows pide permiso una vez).
async function ensureVpnService(config) {
  serviceCache = await vpn.runServiceSetup('status', { script: vpnFiles().script });
  const ready = () => vpnClient?.available && vpnClient.status?.configured && vpnClient.status.target === config.server + ':' + config.port && vpnClient.status.pin === config.pin;
  if (!serviceCache?.installed || serviceOutdated() || (vpnClient?.available && !ready())) {
    vpnStep('openconnect', serviceCache?.installed ? 'Actualizando el servicio LumaCast VPN… acepta el permiso de Windows.' : 'Instalando el servicio LumaCast VPN… acepta el permiso de Windows.');
    const result = await vpn.runServiceSetup('configure', { ...vpnFiles(), config });
    if (!result.ok) throw new Error(result.cancelled ? 'Se necesita el permiso de Windows para instalar el servicio LumaCast VPN.' : result.error || 'No se pudo instalar el servicio LumaCast VPN.');
    serviceCache = await vpn.runServiceSetup('status', { script: vpnFiles().script });
  }
  vpnClient?.reconnectNow();
  for (let i = 0; i < 40 && !(vpnClient?.available && vpnClient.status); i++) { await wait(250); vpnClient?.reconnectNow(); }
  if (!vpnClient?.available) throw new Error('El servicio LumaCast VPN no responde. Prueba «Reinstalar servicio» en la tuerca.');
  if (!vpnClient.status?.configured) throw new Error('El servicio LumaCast VPN no recibió la conexión. Soporte TI: tuerca → Guardar y aplicar.');
}
async function connectWithOpenConnect(config, credentials) {
  await ensureVpnService(config);
  vpnStep('openconnect', 'Conectando con OpenConnect…');
  vpnClient.connect(credentials);
  const result = await new Promise(resolve => {
    const timer = setTimeout(() => finish({ ok: false, error: 'OpenConnect tardó demasiado en conectar.', code: 'timeout' }), 90000);
    const finish = value => { clearTimeout(timer); vpnClient.off('status', onStatus); vpnClient.off('message', onMessage); resolve(value); };
    const onStatus = status => {
      if (status.state === 'connected') finish({ ok: true });
      else if (status.state === 'error') finish({ ok: false, code: status.code, error: status.message });
      else if (status.message) vpnStep('openconnect', status.message);
    };
    const onMessage = message => { if (message.type === 'error') finish({ ok: false, error: message.message }); };
    vpnClient.on('status', onStatus); vpnClient.on('message', onMessage);
  });
  return result;
}
// Conecta la VPN (panel VPN o burbuja de la barra flotante). input: credenciales del formulario o
// null para usar las guardadas; sin credenciales devuelve needsCredentials.
async function connectVpn(method, input) {
  if (!VPN_METHODS.includes(method)) throw new Error('Opción de conexión no válida.');
  if (vpnBusy) throw new Error('Ya se está conectando.');
  const config = vpnStore().get();
  await vpnState(true);
  if (!config.configured) throw new Error('Soporte TI aún no configura la conexión VPN (tuerca).');
  const credentials = input ? vpn.normalizeCredentials(input) : vpnCredentials().get();
  if (!credentials) return { needsCredentials: true, method, message: '', ...(await vpnState()) };
  try {
    vpnStep(method, 'Revisando el certificado del firewall…');
    await vpn.verifyServer(config);
    const result = method === 'cli' ? await connectWithCli(config, credentials) : method === 'auto' ? await connectWithAuto(config, credentials) : await connectWithOpenConnect(config, credentials);
    if (result.ok) {
      vpnMethod = method;
      if (input && input.remember !== false) vpnCredentials().save(credentials);
      for (let i = 0; i < 10 && !vpnConnection().connected; i++) await wait(500);
      return vpnState();
    }
    if (result.code === 'auth') return { needsCredentials: true, method, message: result.error || 'Usuario o contraseña incorrectos.', ...(await vpnState()) };
    throw new Error(result.error || 'No se pudo conectar la VPN.');
  } finally { vpnBusy = null; void pushVpn(); }
}
// Cierra la conexión VPN con la misma vía con que se conectó (panel VPN o burbuja de la barra flotante).
async function disconnectVpn() {
  if (vpnBusy) throw new Error('La VPN ya está ocupada; espera un momento.');
  vpnStep('auto', 'Cerrando la conexión VPN…', 'disconnect');
  if (!fortiCache) await vpnState(true);
  const config = vpnStore().get(), connection = vpnConnection();
  try {
    if (connection.via === 'openconnect') { vpnStep('openconnect', 'Desconectando…'); vpnClient.disconnect(); }
    else if (fortiCache?.cli) { vpnStep('cli', 'Desconectando…'); await vpn.runCli(fortiCache.cliExe, vpn.cliArgs('disconnect', config.name), { timeout: 30000 }); }
    else {
      vpnStep('auto', 'Desconectando…');
      const result = await vpn.runFortiAuto('disconnect', { script: unpacked(path.join(__dirname, 'native', 'forticlient-auto.ps1')), exe: fortiCache.executable, onStep: step => vpnStep('auto', step) });
      if (!result.ok) throw new Error(result.error || 'No se pudo desconectar.');
    }
    for (let i = 0; i < 20 && vpnConnection().connected; i++) await wait(500);
  } finally { vpnBusy = null; void pushVpn(); }
  return vpnState();
}
async function openFortiClient() {
  const status = fortiCache?.installed ? fortiCache : await fortiClientStatus();
  if (!status.installed) throw new Error('FortiClient VPN no está instalado en este equipo.');
  const error = await shell.openPath(status.executable);
  if (error) throw new Error('No se pudo abrir FortiClient VPN: ' + error);
}
function sendToApp(message) { if (win && !win.isDestroyed()) win.webContents.send('session-event', message); }
function widgetCommand(command) {
  if (command === 'menu') showWindow();
  else if (command === 'transmit' || command === 'vpn' || command === 'updates' || command === 'weather' || command === 'home' || command === 'internet') { showWindow(); sendToApp({ type: 'widget-command', command }); }
  else if (command === 'stop') sendToApp({ type: 'widget-command', command });
  // Burbuja VPN sin conectar: con usuario guardado conecta en segundo plano (la burbuja muestra la
  // carga); si faltan datos o hay un error, abre el panel VPN para pedirlos o mostrarlo.
  else if (command === 'vpn-connect') {
    const config = vpnStore().get();
    if (!config.configured || !vpnCredentials().get()) { showWindow(); sendToApp({ type: 'widget-command', command: 'vpn-connect' }); return; }
    void connectVpn('auto', null).then(info => {
      if (info.needsCredentials) { showWindow(); sendToApp({ type: 'widget-command', command: 'vpn-login', message: info.message }); }
    }).catch(error => { showWindow(); sendToApp({ type: 'widget-command', command: 'vpn' }); sendToApp({ type: 'vpn-state-error', message: error.message }); });
  }
  // Burbuja VPN en verde (conectada): desconecta sin abrir LumaCast.
  else if (command === 'vpn-disconnect') void disconnectVpn().then(pushVpn).catch(error => { pushWidgetState(); sendToApp({ type: 'vpn-state-error', message: error.message }); });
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
// Equipos de gama baja (≤ 8 GB de memoria o ≤ 4 núcleos): JavaScript prioriza usar poca memoria.
const lowEndPc = require('node:os').totalmem() <= 8.5 * 1024 ** 3 || require('node:os').cpus().length <= 4;
if (lowEndPc) app.commandLine.appendSwitch('js-flags', '--optimize-for-size');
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
  startVpn(); startOsUpdates();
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
  const weatherStatus = () => ({ configured: !!openWeather?.configured, usage: openWeather?.usage(), last: weather?.last ? { provider: weather.last.provider, ok: weather.last.ok, temperature: weather.last.temperature, feelsLike: weather.last.feelsLike, humidity: weather.last.humidity, wind: weather.last.wind, uv: weather.last.uv, text: weather.last.text, icon: weather.last.icon, city: weather.last.city, country: weather.last.country, source: weather.last.source, updatedAt: weather.last.updatedAt, note: weather.last.note } : null, manual: weather?.manual || null, error: weather?.providerError || '' });
  handle('weather-settings', () => weatherStatus());
  // Clima al abrir su ventana: sin clave ni datos del usuario (Open-Meteo si no hay clave de OpenWeather).
  handle('weather-now', async () => { await weather.current(); return weatherStatus(); });
  handle('weather-search', query => weather.searchPlaces(query));
  handle('weather-place', async place => {
    await weather.setManual(place);
    fs.writeFile(weatherPlaceFile(), JSON.stringify(weather.manual), () => {});
    return weatherStatus();
  });
  handle('weather-key-save', async key => { openWeather.keyStore.set(key); await weather.reload(); return weatherStatus(); });
  handle('weather-key-clear', async () => { openWeather.keyStore.clear(); await weather.reload(); return weatherStatus(); });
  // Internet y conexiones.
  handle('internet-info', async () => {
    const vpnOn = vpnConnection().connected;
    const [ip, place] = await Promise.all([
      net.fetch('https://ipapi.co/json/', { headers: { 'User-Agent': 'LumaCast' }, cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      weather ? weather.autoPlace().catch(() => null) : null
    ]);
    return {
      network: lastNetwork, vpn: vpnOn, vpnName: vpnOn ? (vpnStore().get().name || 'VPN') : '',
      isp: String(ip?.org || '').slice(0, 80), city: String(place?.city || ip?.city || '').slice(0, 80), country: String(place?.country || ip?.country_name || '').slice(0, 60)
    };
  });
  handle('internet-speed', () => speedTest.run(progress => sendToApp({ type: 'internet-progress', progress })));
  handle('internet-cancel', () => { speedTest.cancel(); });
  handle('internet-watch', on => {
    internetWatching = !!on;
    if (internetWatching) {
      stability.start();
      const settings = config.getConfiguration();
      if (!testMode) networkMonitor?.start(!settings.isReceiver && settings.receiverHost ? settings.receiverHost : '');
    }
    else { stability.stop(); speedTest.cancel(); if (!widget?.visible) networkMonitor?.stop(); }
    return stability.snapshot();
  });
  // Actualizaciones S.O.
  handle('os-updates-state', () => updatesState(true));
  handle('os-updates-activate', async () => {
    const result = await osUpdates.runSetup('install', updatesFiles());
    if (!result.ok) throw new Error(result.error || 'No se pudo activar el servicio de actualizaciones.');
    updatesSetup = null; updatesClient?.reconnectNow();
    return updatesState(true);
  });
  handle('os-updates-search', () => { updatesClient.send({ cmd: 'search' }); });
  handle('os-updates-install', ids => {
    const list = Array.isArray(ids) ? ids.filter(id => /^[0-9a-f-]{36}$/i.test(String(id))).slice(0, 200) : [];
    updatesClient.send({ cmd: 'install', ids: list });
  });
  // Reinicio pedido por el usuario en LumaCast (en 30 s, con aviso de Windows).
  handle('os-updates-restart', () => new Promise((resolve, reject) => {
    require('node:child_process').execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'shutdown.exe'), ['/r', '/t', '30', '/c', 'LumaCast: reinicio para terminar las actualizaciones de Windows.'], { windowsHide: true }, error => (error ? reject(new Error('No se pudo reiniciar el equipo.')) : resolve()));
  }));
  const needService = () => { if (!updatesClient?.available) throw new Error('El servicio de LumaCast no está activo.'); };
  const findDevice = id => { const device = devicesList?.devices.find(item => item.id === id); if (!device) throw new Error('No se encontró el dispositivo; actualiza la lista.'); return device; };
  handle('drivers-state', () => driversState());
  handle('drivers-list', () => { needService(); updatesClient.send({ cmd: 'drivers-list' }); });
  handle('drivers-search', async id => drivers.searchDevice(findDevice(String(id)), { fetch: net.fetch.bind(net), osName: windows11() ? 'Windows 11' : 'Windows 10' }));
  handle('driver-install', async input => {
    needService();
    const device = findDevice(String(input?.device || '')), info = await drivers.downloadInfo(String(input?.update || ''), { fetch: net.fetch.bind(net) });
    updatesClient.send({ cmd: 'driver-install', url: info.url, digest: info.digest, title: String(input?.title || device.name).slice(0, 200), version: String(input?.version || '').slice(0, 40), device: device.id });
  });
  handle('gpu-check', async id => {
    const device = findDevice(String(id));
    if (!/nvidia/i.test(device.name)) return null;
    const latest = await drivers.nvidiaLatest(device.name, { fetch: net.fetch.bind(net), windows11: windows11() });
    const installed = drivers.nvidiaVersion(device.version);
    return latest && { ...latest, installed, newer: drivers.compareVersions(latest.version, installed) > 0 };
  });
  handle('gpu-install', async id => {
    needService();
    const device = findDevice(String(id));
    const latest = await drivers.nvidiaLatest(device.name, { fetch: net.fetch.bind(net), windows11: windows11() });
    if (!latest) throw new Error('NVIDIA no entregó un controlador para esta tarjeta.');
    updatesClient.send({ cmd: 'gpu-install', url: latest.url, version: latest.version, title: 'NVIDIA ' + latest.name + ' ' + latest.version, device: device.id });
  });
  handle('diag-state', () => { updatesClient?.send({ cmd: 'drivers-status' }); return diagState(); });
  handle('diag-run', full => { needService(); updatesClient.send({ cmd: 'diag-run', full: !!full }); });
  handle('diag-memory-test', () => { needService(); updatesClient.send({ cmd: 'memory-test' }); });
  handle('ai-state', () => aiState());
  handle('ai-models', input => aiListModels(String(input?.provider || ''), !!input?.refresh));
  handle('ai-open-key-page', id => shell.openExternal(ai.PROVIDERS[String(id)]?.keyUrl || 'https://aistudio.google.com/apikey'));
  handle('ai-clipboard-key', id => { const text = clipboard.readText().trim(); return ai.PROVIDERS[String(id)]?.keyPattern.test(text) ? text : ''; });
  handle('ai-set-key', async input => {
    aiSetup(); await aiCompanyLoad(); const id = String(input?.provider || '');
    aiKeys.set(id, input?.key);
    try { await aiListModels(id, true); } catch (error) { aiKeys.clear(id); throw error; }
    // Clave de empresa: queda para todos los usuarios de este equipo (sin cuenta propia).
    if (input?.company && ai.PROVIDERS[id]?.company) { const key = aiKeys.get(id); aiKeys.clear(id); await aiCompanySave({ ...aiCompany, [id]: key }); }
    return aiState();
  });
  handle('ai-local-open', () => shell.openExternal('https://ollama.com/download/windows'));
  handle('ai-local-pull', async () => {
    await aiLocalCheck();
    if (!aiLocal.running) throw new Error('Primero instala y abre la IA local (Ollama).');
    if (aiLocal.pull) return;
    const model = aiLocalModel().id;
    aiLocal.pull = { model, percent: 0, status: 'Empezando' };
    sendToApp({ type: 'ai-local', pull: aiLocal.pull });
    try {
      const response = await net.fetch('http://127.0.0.1:11434/api/pull', { method: 'POST', body: JSON.stringify({ model, stream: true }) });
      if (!response.ok || !response.body) throw new Error('La IA local no pudo descargar el modelo.');
      const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '', last = 0;
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true }); const lines = buffer.split('\n'); buffer = lines.pop();
        for (const line of lines) {
          let item; try { item = JSON.parse(line); } catch { continue; }
          if (item.error) throw new Error('IA local: ' + String(item.error).slice(0, 160));
          if (item.total) aiLocal.pull.percent = Math.round((item.completed || 0) / item.total * 100);
          aiLocal.pull.status = item.status === 'success' ? 'Listo' : /pulling/.test(item.status || '') ? 'Descargando' : 'Preparando';
          if (Date.now() - last > 700 || item.status === 'success') { last = Date.now(); sendToApp({ type: 'ai-local', pull: aiLocal.pull }); }
        }
      }
      delete aiModels.local;
      await aiPrefsSelect('local', model);
      aiLocal.pull = null; sendToApp({ type: 'ai-local', pull: null, done: model });
    } catch (error) { aiLocal.pull = null; sendToApp({ type: 'ai-local', pull: null, error: error.message || 'No se pudo descargar el modelo.' }); }
  });
  handle('ai-oauth', async id => {
    aiSetup();
    if (id !== 'openrouter') throw new Error('Este proveedor se conecta con su clave.');
    const key = await ai.openRouterLogin({ openExternal: url => shell.openExternal(url), fetch: net.fetch.bind(net) });
    aiKeys.set('openrouter', key); await aiListModels('openrouter', true);
    win?.show(); win?.focus();
    return aiState();
  });
  handle('ai-remove', async id => {
    aiSetup(); await aiCompanyLoad(); id = String(id);
    if (aiKeys.has(id)) aiKeys.clear(id);
    else if (aiCompany[id]) { const next = { ...aiCompany }; delete next[id]; await aiCompanySave(next); }
    delete aiModels[id]; return aiState();
  });
  handle('ai-select', input => {
    const provider = String(input?.provider || ''), model = String(input?.model || '').slice(0, 120);
    if (!ai.PROVIDERS[provider] || !/^[A-Za-z0-9._:/-]+$/.test(model)) throw new Error('Modelo no válido.');
    aiPrefsSelect(provider, model);
  });
  handle('onedrive-status', () => onedriveStatus());
  handle('onedrive-restart', () => testMode ? { ok: true, message: 'Simulado en modo de prueba.' } : onedriveRestart());
  handle('ai-send', async input => {
    const history = (Array.isArray(input?.history) ? input.history : []).filter(item => ['user', 'assistant'].includes(item?.role) && typeof item.content === 'string').map(item => ({ role: item.role, content: item.content.slice(0, 4000) })).slice(-16);
    return aiAsk(history);
  });
  handle('ai-chats', () => aiChatList());
  handle('ai-actions-log', () => aiActionsLog().slice(-100).reverse());
  handle('ai-chat-get', id => aiChatsLoad().find(chat => chat.id === String(id)) || null);
  handle('ai-chat-save', input => {
    const id = String(input?.id || ''); if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('Chat no válido.');
    const messages = (Array.isArray(input?.messages) ? input.messages : []).filter(item => ['user', 'assistant'].includes(item?.role) && typeof item.content === 'string').slice(-80).map(item => ({ role: item.role, content: item.content.slice(0, 8000), meta: String(item.meta || '').slice(0, 200) }));
    const chats = aiChatsLoad().filter(chat => chat.id !== id);
    if (messages.length) chats.push({ id, title: String(input?.title || messages[0].content).replace(/\s+/g, ' ').slice(0, 60), updated: Date.now(), messages });
    aiChatsSave(chats); return aiChatList();
  });
  handle('ai-chat-delete', id => { aiChatsSave(aiChatsLoad().filter(chat => chat.id !== String(id))); return aiChatList(); });
  handle('ai-usage', () => { aiSetup(); return aiUsage.summary(); });
  handle('ai-usage-clear', () => { aiSetup(); aiUsage.clear(); return aiUsage.summary(); });
  handle('repairs-state', () => { updatesClient?.send({ cmd: 'repair-status' }); return repairsState(); });
  handle('repairs-run', ids => {
    const list = repairs.validRepairs(ids);
    if (!list.length) throw new Error('Elige al menos una reparación.');
    if (!updatesClient?.available) throw new Error('El servicio de LumaCast no está activo.');
    updatesClient.send({ cmd: 'repair', ids: list });
  });
  handle('tpm-scan', () => { if (!updatesClient?.available) throw new Error('El servicio de LumaCast no está activo.'); updatesClient.send({ cmd: 'tpm-scan' }); });
  handle('tpm-fix', fix => {
    if (!['prepare', 'device', 'hello'].includes(fix)) throw new Error('Solución desconocida.');
    if (!updatesClient?.available) throw new Error('El servicio de LumaCast no está activo.');
    updatesClient.send({ cmd: 'tpm-fix', fix });
  });
  // Office/Teams con error del TPM (80090016): se restablece su inicio de sesión en esta cuenta.
  handle('tpm-office-reset', () => new Promise(resolve => {
    require('node:child_process').execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe'), ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 15000 }, (error, stdout) => {
      const open = repairs.openOfficeApps(stdout);
      if (open.length) return resolve({ ok: false, open, message: 'Cierra primero: ' + open.map(name => name.replace(/\.exe$/i, '')).join(', ') + '.' });
      try { resolve(repairs.resetOfficeSignIn()); } catch (failure) { resolve({ ok: false, message: 'No se pudo restablecer: ' + failure.message }); }
    });
  }));
  handle('weather-open', () => shell.openExternal(weather?.last?.provider === 'OpenWeather' ? 'https://openweathermap.org/' : 'https://open-meteo.com/'));
  // VPN con FortiClient: la conexión la define Soporte TI (tuerca) y la aplica en FortiClient.
  handle('vpn-status', () => vpnState(true));
  handle('vpn-read-certificate', input => vpn.fetchPin(input));
  handle('vpn-config-save', async input => {
    const config = vpnStore().save(input), status = await fortiClientStatus();
    if (status.installed) await vpn.runElevated(vpn.tunnelScript(config, { fcconfig: path.join(path.dirname(status.executable), 'FCConfig.exe') }));
    // El servicio LumaCast VPN (opción 3) guarda la misma conexión en su carpeta protegida.
    if ((await vpn.runServiceSetup('status', { script: vpnFiles().script })).installed) {
      const result = await vpn.runServiceSetup('configure', { ...vpnFiles(), config });
      if (!result.ok) throw new Error(result.error || 'No se pudo aplicar la conexión en el servicio LumaCast VPN.');
      vpnClient?.reconnectNow();
    }
    return vpnState(true);
  });
  // Conectar con una de las tres opciones. Revisa antes el certificado del firewall. Si faltan las
  // credenciales (o son incorrectas) devuelve { needsCredentials } para que el panel las pida.
  handle('vpn-connect', (method, input) => connectVpn(method, input));
  handle('vpn-disconnect', () => disconnectVpn());
  // Instala (o actualiza) el servicio LumaCast VPN; Windows pide permiso de administrador.
  handle('vpn-service-install', async () => {
    const config = vpnStore().get();
    const result = await vpn.runServiceSetup(config.configured ? 'configure' : 'install', { ...vpnFiles(), ...(config.configured ? { config } : {}) });
    if (!result.ok) throw new Error(result.error || 'No se pudo instalar el servicio LumaCast VPN.');
    vpnClient?.reconnectNow();
    await wait(1500);
    return vpnState(true);
  });
  handle('vpn-traffic', () => { const connection = vpnConnection(); return connection.connected ? vpn.adapterTraffic(connection.via, { ip: connection.ip }) : null; });
  handle('vpn-forget', () => { vpnCredentials().clear(); return vpnState(); });
  handle('vpn-open-forticlient', async () => { await openFortiClient(); return true; });
  // FortiClient VPN: instalar si falta, buscar la última versión oficial y actualizar.
  handle('vpn-forticlient', async mode => {
    if (!['install', 'latest', 'update'].includes(mode)) throw new Error('Acción no válida');
    const result = await fortiClientSetup(mode);
    if (!result.ok) throw new Error(result.error || 'FortiClient no respondió.');
    return { result, ...(await vpnState(true)) };
  });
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
  // Al iniciar Windows (--background): el receptor queda en segundo plano como siempre; los demás
  // equipos arrancan con la barra flotante, sin abrir la ventana.
  const background = app.commandLine.hasSwitch('background') || app.commandLine.hasSwitch('receiver');
  const startHidden = !initial.needsSetup && initial.isReceiver && background;
  const startInWidget = !initial.needsSetup && !initial.isReceiver && background;
  returnToTray = startHidden;
  configureAppStartup(app, process.env);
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
  widget = new FloatingWidget({
    getState: widgetState, onCommand: widgetCommand, positionFile: path.join(app.getPath('userData'), 'widget-position.json'),
    idleMs: testMode && Number(process.env.LUMACAST_WIDGET_IDLE_MS) > 0 ? Number(process.env.LUMACAST_WIDGET_IDLE_MS) : undefined,
    chat: widgetChat
  });
  startIdleWatch();
  // Pruebas: acceso a la barra para fijar el fondo adaptativo sin depender del escritorio real.
  if (testMode) global.lumaTestWidget = widget;
  tray = createTray(path.join(__dirname, 'icon.ico'), { open: () => showWindow(), hide: minimizeToWidget, resetWidget: () => widget.resetPosition(), quit: () => { quitting = true; app.quit(); } });
  win.once('ready-to-show', () => { if (startHidden) win.setSkipTaskbar(true); else if (startInWidget) minimizeToWidget(); else showWindow(); });
  // La X no cierra LumaCast: sigue funcionando en la barra flotante. Para salir de verdad:
  // icono junto al reloj > clic derecho > Cerrar LumaCast.
  win.on('close', event => {
    if (quitting || !tray || tray.isDestroyed()) return;
    event.preventDefault();
    minimizeToWidget();
  });
  networkMonitor = new NetworkMonitor(network => { lastNetwork = network; widget.update({ network }); if (internetWatching) sendToApp({ type: 'internet-network', network }); });
  speedTest = new internet.SpeedTest({ fetch: (url, options) => net.fetch(url, options) });
  stability = new internet.StabilityMonitor({ targets: internetTargets, onSample: series => sendToApp({ type: 'internet-stability', series }) });
  // Clave de OpenWeather cifrada con Windows en la carpeta de datos de este equipo (nunca en el repositorio).
  openWeather = new OpenWeatherClient({
    fetch: (url, options) => net.fetch(url, options),
    keyStore: new KeyStore({ file: path.join(app.getPath('userData'), 'openweather.key'), crypto: safeStorage }),
    stateFile: path.join(app.getPath('userData'), 'openweather-cache.json')
  });
  // Restos de la versión con Meteored (0.21.x): su clave y su caché ya no se usan.
  for (const name of ['meteored.key', 'meteored-cache.json']) fs.rm(path.join(app.getPath('userData'), name), { force: true }, () => {});
  let manualPlace = null; try { manualPlace = JSON.parse(fs.readFileSync(weatherPlaceFile(), 'utf8')); } catch {}
  weather = new WeatherService({ fetch: (url, options) => net.fetch(url, options), provider: openWeather, manual: manualPlace, onUpdate: data => widget.update({ weather: data }) });
  // Al minimizar, LumaCast se convierte en la barra flotante sobre la barra de tareas.
  win.on('minimize', minimizeToWidget);
  win.on('restore', hideWidget);
  win.on('show', hideWidget);
  // Con la ventana oculta o minimizada, las animaciones decorativas se detienen (ver motion.js).
  // Además, sin transmisión en curso, la ventana oculta frena sus temporizadores (como una pestaña
  // en segundo plano del navegador). Al transmitir o recibir sigue a ritmo completo.
  const motion = visible => () => {
    sendToApp({ type: 'window-visibility', visible });
    if (win.isDestroyed()) return;
    win.webContents.setBackgroundThrottling(!visible && !sending && !signaling.socket && !config.getConfiguration().isReceiver);
  };
  win.on('minimize', motion(false)); win.on('hide', motion(false));
  win.on('focus', () => sendToApp({ type: 'window-focus', focused: true }));
  win.on('blur', () => sendToApp({ type: 'window-focus', focused: false }));
  win.on('restore', motion(true)); win.on('show', motion(true));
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
app.on('before-quit', () => { quitting = true; clearInterval(vpnTimer); vpnClient?.stop(); updatesClient?.stop(); widget?.dispose(); updateWatcher?.stop(); networkMonitor?.stop(); weather?.stop(); windowsCatalog.close(); transmissionBadge?.dispose(); if (tray && !tray.isDestroyed()) tray.destroy(); releaseBlocker(); void signaling.stop(); });
