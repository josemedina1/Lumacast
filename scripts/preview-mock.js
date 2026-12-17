// API simulada de LumaCast para la vista web (solo diseño). Reemplaza a window.tsg de Electron.
let weatherKey = false;
let weatherMachines = 1;
const weatherInfo = () => ({ configured: weatherKey, usage: { used: weatherKey ? 3 : 0, budget: Math.floor(45 / weatherMachines), limit: 50, machines: weatherMachines, refreshMinutes: Math.max(45, Math.ceil(1440 / Math.max(1, Math.floor(45 / weatherMachines) - 3))), places: weatherKey ? 1 : 0, placesLimit: 8 }, last: { ok: true, provider: weatherKey ? 'Meteored' : 'Open-Meteo', temperature: 21, text: 'Despejado', city: 'Providencia' }, error: '' });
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
    return { ...saved, needsSetup: false, isReceiver: saved.role === 'receiver', localAddresses: ['192.168.130.25'], suggestedRole: 'sender', version };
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

  window.tsg = {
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
    // Clima (vista previa): simula guardar la clave sin consultar Meteored.
    weatherSettings: async () => weatherInfo(),
    saveWeatherKey: async key => { if (!/^[\w.-]{16,200}$/.test(key)) throw new Error('La clave de Meteored no tiene un formato válido.'); weatherKey = true; return weatherInfo(); },
    clearWeatherKey: async () => { weatherKey = false; return weatherInfo(); },
    setWeatherMachines: async count => { weatherMachines = count; return weatherInfo(); },
    openMeteored: async () => {},
    fullscreen: async () => { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); return !!document.fullscreenElement; },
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

  if (params.get('actualizacion') === '1') setTimeout(() => emit({ type: 'update-available', latest: '0.15.0' }), 800);
  // Aviso discreto: esta no es la app real.
  addEventListener('DOMContentLoaded', () => {
    const note = document.createElement('div');
    note.textContent = 'VISTA WEB · solo diseño';
    Object.assign(note.style, { position: 'fixed', left: '50%', bottom: '34px', transform: 'translateX(-50%)', padding: '4px 10px', borderRadius: '12px', fontSize: '10px', letterSpacing: '1px', background: '#e8a33d', color: '#2b1a00', zIndex: 10, pointerEvents: 'none' });
    document.body.append(note);
  });
})();
