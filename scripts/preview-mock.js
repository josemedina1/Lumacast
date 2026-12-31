// VPN de la vista web: FortiClient VPN 7.4.7 (con licencia) simulado. La contraseña «mala» falla.
let vpnConfig = { name: 'Empresa', server: '', port: 443, pin: '', configured: false }, vpnApplied = false, vpnConnected = false, vpnSince = '', vpnUser = '', vpnMethod = '', vpnServiceInstalled = false;
const mockVpn = () => ({ forti: { installed: true, name: 'FortiClient VPN', version: '7.4.3.6002', cli: false, profiles: vpnApplied ? [vpnConfig.name] : [], tunnels: [], adapter: 'Ethernet 3' }, config: vpnConfig, applied: vpnApplied && vpnConfig.configured, connection: { connected: vpnConnected, ip: vpnConnected ? '10.212.134.100' : '', since: vpnSince, via: vpnConnected ? (vpnMethod === 'openconnect' ? 'openconnect' : 'forticlient') : '' }, service: { installed: vpnServiceInstalled, running: vpnServiceInstalled, version: vpnServiceInstalled ? '1.0.0' : '', available: vpnServiceInstalled, configured: vpnServiceInstalled && vpnConfig.configured }, savedUser: vpnUser, busy: null, method: vpnConnected ? vpnMethod : '' });
// API simulada de LumaCast para la vista web (solo diseño). Reemplaza a window.tsg de Electron.
let weatherKey = false;
const weatherInfo = () => ({ configured: weatherKey, usage: { used: weatherKey ? 3 : 0, budget: 300, refreshMinutes: 10 }, last: { ok: true, provider: weatherKey ? 'OpenWeather' : 'Open-Meteo', temperature: 21, text: 'Cielo claro', city: 'Providencia' }, error: '' });
// Parámetros: ?rol=receptor muestra la pantalla del receptor; ?actualizacion=1 simula una versión nueva.
(function () {
  if (window.tsg) return;
  const params = new URLSearchParams(location.search);
  const KEY = 'lumacast-preview-settings';
  const installed = '__VERSION__';
  const version = installed + ' · vista web';
  const listeners = [];
  const emit = message => listeners.forEach(callback => callback(message));
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const desktopOnly = () => Promise.reject(new Error('Vista web: la transmisión solo funciona en la app de escritorio LumaCast. Aquí puedes revisar las pantallas y la configuración.'));

  function load() {
    try { const saved = JSON.parse(localStorage.getItem(KEY)); if (saved?.role) return saved; } catch {}
    return { role: params.get('rol') === 'receptor' ? 'receiver' : 'sender', receiverHost: '192.168.130.14', quality: 'balanced', autoStartReceiver: true };
  }
  function configuration() {
    const saved = load();
    return { ...saved, needsSetup: false, isReceiver: saved.role === 'receiver', localAddresses: ['192.168.130.25'], suggestedRole: 'sender', version, features: featuresState() };
  }
  function thumbnail(label, background, accent) {
    const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = 135;
    const context = canvas.getContext('2d');
    context.fillStyle = background; context.fillRect(0, 0, 240, 135);
    context.fillStyle = accent; context.fillRect(0, 0, 240, 16);
    context.fillStyle = '#ffffff99'; for (let i = 0; i < 5; i++) context.fillRect(14, 30 + i * 18, 120 + (i * 37) % 90, 8);
    context.fillStyle = '#fff'; context.font = '600 13px Segoe UI'; context.fillText(label, 14, 125);
    return canvas.toDataURL();
  }

  // Funciones visibles (vista web): se recuerda en el navegador. ?funciones=transmitir abre en «Solo transmitir».
  const features = __FEATURES__, FKEY = 'lumacast-preview-features-2';
  let shown = null, pin = '', unlocked = false;
  try { shown = JSON.parse(localStorage.getItem(FKEY)); } catch {}
  if (params.get('funciones') === 'transmitir') shown = ['cast', 'avatar', 'widget'];
  function featuresState() {
    const tools = features.filter(item => !item.extra && (!shown || shown.includes(item.id))).map(item => item.id);
    return { features, shown: shown || features.map(item => item.id), restricted: !!shown, castOnly: tools.length === 1 && tools[0] === 'cast', hasPin: !!pin, needsPin: !!pin && !unlocked };
  }
  const tsg = {
    recordState: async () => ({ phase: 'idle', folder: 'Videos\\Grabaciones-LumaCast', list: [{ name: 'Grabación 2026-12-30 10.15.00.mp4', size: 18400000, time: Date.now(), seconds: 74 }], displays: [{ id: '1', name: 'Pantalla 1 (principal)', size: '1920 × 1080' }, { id: '2', name: 'Pantalla 2', size: '1920 × 1080' }] }),
    voiceState: async () => ({ phase: 'idle', current: null, partial: {}, lag: 0, list: [], langs: { auto: 'Detectar idioma', es: 'Español', en: 'Inglés', pt: 'Portugués', it: 'Italiano' } }),
    // Arregla todo: las mismas casillas de la app, sin poder ejecutarlas.
    osUpdatesState: async () => ({ supported: true, service: { installed: true, running: true, available: true } }),
    repairsState: async () => ({ catalog: __REPAIRS__, repair: {}, tpm: null, tpmHistory: null }),
    featuresState: async () => featuresState(),
    featuresUnlock: async value => { if (value !== pin) throw new Error('PIN incorrecto.'); unlocked = true; return featuresState(); },
    featuresLock: async () => { unlocked = false; },
    featuresSave: async input => {
      if (!input.shown.some(id => !features.find(item => item.id === id).extra)) throw new Error('Deja al menos una función a la vista.');
      if (input.pin && !/^\d{4,8}$/.test(input.pin)) throw new Error('El PIN debe tener entre 4 y 8 números.');
      shown = input.shown.length === features.length ? null : input.shown; unlocked = false;
      if (input.pin !== undefined) pin = input.pin || '';
      localStorage.setItem(FKEY, JSON.stringify(shown)); return featuresState();
    },
    configuration: async () => configuration(),
    saveConfiguration: async input => {
      if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(input?.receiverHost || '')) throw new Error('Ingresa una dirección IPv4 válida para el receptor.');
      localStorage.setItem(KEY, JSON.stringify({ role: input.role, receiverHost: input.receiverHost, quality: input.quality, autoStartReceiver: input.autoStartReceiver }));
      return { ...configuration(), startup: { skipped: true } };
    },
    sources: async () => {
      await wait(250);
      return [
        { id: 'screen:1:0', name: 'Pantalla 1', type: 'screen', displayId: '1', isPrimary: true, thumbnail: thumbnail('Pantalla 1', '#1d4f7a', '#0f2d47'), minimized: false },
        { id: 'screen:2:0', name: 'Pantalla 2', type: 'screen', displayId: '2', isPrimary: false, thumbnail: thumbnail('Pantalla 2', '#3d5a3a', '#223821'), minimized: false },
        { id: 'window:101:0', name: 'Presentación - PowerPoint', type: 'window', displayId: '', isPrimary: false, thumbnail: thumbnail('PowerPoint', '#a5412a', '#7a2d1c'), minimized: false },
        { id: 'window:102:0', name: 'Navegador - Edge', type: 'window', displayId: '', isPrimary: false, thumbnail: thumbnail('Edge', '#2a6fa5', '#1b4d75'), minimized: false },
        { id: 'window:103:0', name: 'Informe mensual.xlsx - Excel', type: 'window', displayId: '', isPrimary: false, thumbnail: '', minimized: true }
      ];
    },
    selectSource: desktopOnly,
    connect: desktopOnly,
    host: async () => ({ addresses: ['192.168.130.14'], port: 47831, startup: { skipped: true } }),
    disconnectPeer: async () => {}, stop: async () => {}, signal: async () => {}, audio: async () => true, frame: async () => true,
    transmissionStarted: async () => {}, presentationStarted: async () => {},
    displaySettings: async () => {},
    // Clima (vista previa): simula guardar la clave sin consultar OpenWeather.
    weatherSettings: async () => weatherInfo(),
    saveWeatherKey: async key => { if (!/^[A-Za-z0-9]{16,64}$/.test(key)) throw new Error('La clave de OpenWeather no tiene un formato válido (32 letras y números).'); weatherKey = true; return weatherInfo(); },
    clearWeatherKey: async () => { weatherKey = false; return weatherInfo(); },
    openWeatherSite: async () => {},
    vpnStatus: async () => mockVpn(),
    readVpnCertificate: async input => ({ pin: 'pin-sha256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', subject: 'FGT-EJEMPLO', issuer: 'fortinet-subca', validTo: 'Jan 1 00:00:00 2056 GMT', server: input.server, port: +input.port || 443 }),
    saveVpnConfig: async config => { vpnConfig = { name: config.name || 'Empresa', server: config.server, port: +config.port || 443, pin: config.pin, configured: true }; vpnApplied = true; return mockVpn(); },
    installVpnService: async () => { await new Promise(resolve => setTimeout(resolve, 1200)); vpnServiceInstalled = true; return mockVpn(); },
    connectVpn: async (method, credentials) => {
      if (!credentials && !vpnUser) return { needsCredentials: true, method, message: '', ...mockVpn() };
      vpnMethod = method;
      // Pasos como los de la conexión real, para ver la pantalla de carga avanzar.
      const steps = ['Revisando el certificado del firewall…', 'Preparando FortiClient…', 'Abriendo FortiClient en segundo plano…', 'Escribiendo tus credenciales…', 'Conectando con FortiClient…', 'Aceptando el certificado del firewall…'];
      for (const step of steps) { emit({ type: 'vpn-state', state: { ...mockVpn(), busy: { method, step, kind: 'connect' } } }); await new Promise(resolve => setTimeout(resolve, window.__vpnStepMs || 900)); }
      if (credentials?.password === 'mala') return { needsCredentials: true, message: 'Usuario o contraseña incorrectos.', ...mockVpn() };
      if (credentials?.remember !== false && credentials) vpnUser = credentials.username;
      vpnConnected = true; vpnSince = new Date().toISOString(); return mockVpn();
    },
    disconnectVpn: async () => {
      for (const step of ['Cerrando la conexión VPN…', 'Desconectando con FortiClient…']) { emit({ type: 'vpn-state', state: { ...mockVpn(), busy: { method: 'auto', step, kind: 'disconnect' } } }); await new Promise(resolve => setTimeout(resolve, window.__vpnStepMs || 900)); } vpnConnected = false; vpnSince = ''; return mockVpn(); },
    vpnTraffic: async () => (vpnConnected ? { received: 734003, sent: 6512 } : null),
    forgetVpnCredentials: async () => { vpnUser = ''; return mockVpn(); },
    openFortiClient: async () => true,
    fortiClient: async mode => ({ result: { ok: true, latest: '7.4.3.6002', upToDate: mode === 'update' }, ...mockVpn() }),
    fullscreen: async () => { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); return !!document.fullscreenElement; },
    // En la web no hay ventana que achicar: se dibuja su tamaño al centro.
    windowCompact: async height => { const s = document.body.style; for (const [name, value] of Object.entries({ width: '440px', height: height + 'px', margin: '12vh auto 0', outline: '1px solid #33465b' })) height ? s.setProperty(name, value) : s.removeProperty(name); },
    windowAction: async action => { if (action === 'close') { alert('Vista web: en la app de escritorio esto cierra la ventana.'); return null; } return { expanded: false }; },
    onWindowState: () => {},
    onEvent: callback => listeners.push(callback),
    updateCheck: async () => {
      await wait(400);
      if (params.get('actualizacion') !== '1') return { available: false, current: version };
      return { available: true, current: installed, latest: installed.replace(/\d+$/, n => String(Number(n) + 1)), size: 112487248, notes: 'Versión simulada para revisar el modal de actualización.' };
    },
    updateInstall: async () => {
      const total = 112487248;
      for (let received = 0; received <= total; received += total / 20) { emit({ type: 'update-progress', received, total }); await wait(120); }
      return { version: '0.15.0', dryRun: true };
    }
  };
  // Lo que solo existe en la app de escritorio avisa en vez de fallar.
  const onlyInApp = () => Promise.reject(new Error('Vista web: esta función solo trabaja en la app de escritorio.'));
  // Dock y burbujas (vista web): datos de ejemplo.
  const sampleApps = ['Adobe Acrobat', 'AutoCAD 2025 - Español (Spanish)', 'Bloc de notas', 'Calculadora', 'Excel', 'Google Chrome', 'Google Earth Pro', 'Microsoft Edge', 'Microsoft Teams', 'OneDrive', 'Outlook (classic)', 'Paint', 'PowerPoint', 'Visual Studio Code', 'Windows PowerShell ISE (x86)', 'Word'].map(name => ({ name, path: 'C:\\Apps\\' + name + '.lnk' }));
  const sampleIcon = name => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); g.fillStyle = 'hsl(' + name.length * 47 % 360 + ' 65% 48%)'; g.beginPath(); g.roundRect(4, 4, 56, 56, 14); g.fill(); g.fillStyle = '#fff'; g.font = '700 30px Segoe UI'; g.textAlign = 'center'; g.fillText(name[0], 32, 43); return c.toDataURL(); };
  let sampleDock = { enabled: true, edge: 'bottom', autoHide: false, items: ['Google Chrome', 'Word'].map((name, i) => ({ id: String(i), name, path: 'C:\\Apps\\' + name + '.lnk', icon: sampleIcon(name) })) }, sampleBubbles = null;
  tsg.dockState ??= async () => structuredClone(sampleDock);
  tsg.dockUpdate ??= async change => { sampleDock = { ...sampleDock, ...change }; return structuredClone(sampleDock); };
  tsg.dockApps ??= async () => sampleApps;
  tsg.dockAppIcons ??= async paths => { await wait(500); return Object.fromEntries(paths.map(path => [path, sampleIcon(path.split('\\').pop())])); };
  tsg.dockAddApps ??= async paths => { for (const app of sampleApps.filter(item => paths.includes(item.path))) sampleDock.items.push({ id: app.name, ...app, icon: sampleIcon(app.name) }); return { added: paths.length }; };
  tsg.dockRemove ??= async id => { sampleDock.items = sampleDock.items.filter(item => item.id !== id); return structuredClone(sampleDock); };
  tsg.dockMove ??= async (id, index) => { const from = sampleDock.items.findIndex(item => item.id === id), [item] = sampleDock.items.splice(from, 1); sampleDock.items.splice(index, 0, item); return structuredClone(sampleDock); };
  tsg.bubblesState ??= async () => ({ tools: sampleBubbles || [...LumaBubbles.DEFAULT], hidden: [] });
  tsg.bubblesSave ??= async ids => { sampleBubbles = LumaBubbles.clean(ids); return { tools: [...sampleBubbles], hidden: [] }; };
  window.tsg = new Proxy(tsg, { get: (target, name) => target[name] ?? (typeof name === 'string' ? onlyInApp : undefined) });

  if (params.get('actualizacion') === '1') setTimeout(() => emit({ type: 'update-available', latest: '0.15.0' }), 800);
  // Aviso discreto: esta no es la app real.
  addEventListener('DOMContentLoaded', () => {
    const note = document.createElement('div');
    note.textContent = 'VISTA WEB · solo diseño';
    Object.assign(note.style, { position: 'fixed', left: '50%', bottom: '34px', transform: 'translateX(-50%)', padding: '4px 10px', borderRadius: '12px', fontSize: '10px', letterSpacing: '1px', background: '#e8a33d', color: '#2b1a00', zIndex: 10, pointerEvents: 'none' });
    document.body.append(note);
  });
})();
