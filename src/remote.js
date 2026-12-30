// Conexión remota de LumaCast (estilo AnyDesk): cualquier equipo puede conectarse a otro si allá aceptan.
// Los equipos activados como TI, además, ven el estado del equipo y pueden aplicar arreglos.
//   Quien se conecta: ventana remote-view.html (ID, pantalla del otro equipo y panel de información).
//   Usuario: ventana remote-host.html (aceptar o rechazar y, durante la sesión, la barra visible con
//   quién está conectado, «Pausar control» y «Terminar»). Nada se comparte antes de aceptar.
// Pantalla, control y datos viajan directo entre los dos equipos con WebRTC; ver server/remoto.
const { BrowserWindow, ipcMain, screen, session: sessions, desktopCapturer, clipboard } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pairCode, parseId, formatId } = require('./remote-link');
const { powershell, nativeScript, scriptArgs } = require('./helper-host');
const { screenSource } = require('./screen-source');
const { Tunnel } = require('./remote-tunnel');
const analysis = require('./remote-analysis');
const facts = require('./remote-facts');

const RING_MS = 50000, SAMPLE_MS = 2000;
const psQuote = value => "'" + String(value).replace(/'/g, "''") + "'";
const unit = value => Math.min(1, Math.max(0, Number(value) || 0));
const int = (value, limit) => Math.max(-limit, Math.min(limit, Math.round(Number(value) || 0)));

// Teclado, mouse y monitor del equipo del usuario (native/remote-helper.ps1).
class Helper {
  constructor({ onLine, dry }) { Object.assign(this, { onLine, dry }); this.waiting = new Map(); this.queue = []; this.refs = 0; }
  start() {
    this.child = spawn(powershell(), scriptArgs(nativeScript('remote-helper.ps1')), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, LUMACAST_REMOTE_DRY: this.dry ? '1' : '' } });
    let buffer = ''; this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      buffer += chunk; let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
        if (line === 'R') { this.ready = true; for (const text of this.queue.splice(0)) this.write(text); }
        else if (line.startsWith('A ')) { const [, ref, one, many] = line.split(' '); this.waiting.get(ref)?.({ one: Number(one), many: Number(many) }); this.waiting.delete(ref); }
        this.onLine(line);
      }
    });
    this.child.on('error', () => {}); this.child.stdin.on('error', () => {});
    return this;
  }
  // El mouse y las teclas que lleguen antes de estar listo se descartan; el resto espera.
  write(text) { if (this.ready) { try { this.child.stdin.write(text + '\n'); } catch { /* cerrado */ } } else if (/^(mon|foco|normal)/.test(text)) this.queue.push(text); }
  request(command, rest) { const ref = String(++this.refs); return new Promise(resolve => { const timer = setTimeout(() => { this.waiting.delete(ref); resolve(null); }, 15000); this.waiting.set(ref, value => { clearTimeout(timer); resolve(value); }); this.write(`${command} ${ref} ${rest}`); }); }
  // Al cerrar la entrada el ayudante suelta las teclas y termina solo.
  stop() { try { this.child?.stdin.end(); } catch {} const child = this.child; setTimeout(() => { try { child?.kill(); } catch {} }, 1500); }
}

class RemoteDesktop {
  // link: RemoteLink · ps(script): lee datos con PowerShell · fix(name,args): arreglos de LumaCast ·
  // diagnose(): diagnóstico del servicio · ai(input): una consulta a un modelo · log: registro local
  constructor({ link, ps, fix, diagnose, ai, log, folder, icon, testMode = false }) {
    Object.assign(this, { link, ps, fix, diagnose, ai, log, folder, icon, testMode });
    this.host = null; this.view = null; this.call = null; this.cache = new Map(); this.dryLines = [];
    link.on('state', () => this.toView({ t: 'state', state: this.state() }));
    link.on('message', message => this.fromLink(message));
    ipcMain.handle('remote-view', (event, command, value) => { this.trust(event, this.view, 'index.html'); return this.viewAsk(command, value); });
    ipcMain.handle('remote-host', (event, command, value) => { this.trust(event, this.host?.window, 'remote-host.html'); return this.hostAsk(command, value); });
    ipcMain.on('remote-view-tell', (event, command, value) => { if (!this.trusted(event, this.view, 'index.html')) return; if (this.call?.sid) { if (command === 'signal') this.signalOut(this.call, value); else if (command === 'link') this.linkState(this.call, value); } });
    ipcMain.on('remote-host-tell', (event, command, value) => { if (this.trusted(event, this.host?.window, 'remote-host.html')) this.hostTell(command, value); });
    this.hostSession = sessions.fromPartition('lumacast-remoto');
    this.hostSession.setPermissionRequestHandler((contents, permission, callback, details) => callback(contents === this.host?.window?.webContents && !!this.host.mode && (permission === 'display-capture' || (permission === 'media' && Array.isArray(details.mediaTypes) && !details.mediaTypes.length))));
    this.hostSession.setPermissionCheckHandler((contents, permission) => contents === this.host?.window?.webContents && !!this.host?.mode && permission === 'display-capture');
    this.hostSession.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        const current = this.host; if (!current?.mode) return callback({});
        const sources = await current.sources;
        const source = await screenSource(sources, current.display, screen);
        callback(source ? { video: source } : {});
      } catch { callback({}); }
    });
  }
  // Lista de pantallas sin imágenes: tarda cerca de 1 s, así que se pide mientras el usuario decide.
  sources() { const list = desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }); list.catch(() => {}); return list; }
  trusted(event, window, file) { return !!window && !window.isDestroyed() && event.sender === window.webContents && !!event.senderFrame?.url.split('?')[0].endsWith('/' + file); }
  // Las preguntas de una ventana ajena o ya cerrada se rechazan; sus avisos sin respuesta (que pueden llegar
  // justo después de terminar) solo se ignoran: lanzar un error ahí detendría LumaCast.
  trust(event, window, file) { if (!this.trusted(event, window, file)) throw new Error('Origen no autorizado.'); }
  fromLink(message) {
    if (message.t === 'ring') return this.ring(message);
    if (message.t === 'go' || message.t === 'signal' || message.t === 'ended') {
      if (this.host?.sid === message.sid) return this.hostLink(message);
      if (this.call?.sid === message.sid) { if (message.t === 'ended') { this.closeTunnel(this.call); this.call = null; } else if (this.tunnelSignal(this.call, message)) return; return this.toView(message); }
      return;
    }
    if (message.t === 'calling') { if (this.call && this.call.ref === message.ref) { this.call.sid = message.sid; this.toView({ t: 'calling', code: pairCode(message.sid) }); } else this.link.send({ t: 'end', sid: message.sid }); return; }
    if (message.t === 'call-failed' && this.call?.ref === message.ref) { this.call = null; return this.toView(message); }
    if (message.t === 'tech' || message.t === 'status') this.toView(message);
  }

  // ---- Camino de respaldo ----
  // Primero se busca el camino directo. Si en un momento no aparece, o se corta, los dos lados abren también
  // el paso por la central; WebRTC usa el directo si llega a funcionar.
  toSide(side, message) { if (side === this.host) this.toHost(message); else if (side === this.call) this.toView(message); }
  signalOut(side, data) {
    const ip = /^candidate:\S+ 1 udp \d+ (\d+\.\d+\.\d+\.\d+) \d+ typ host/i.exec(data?.candidate?.candidate || ''); if (ip) side.address ||= ip[1];
    // Prueba de una red que bloquea todo lo directo.
    if (this.testMode && process.env.LUMACAST_REMOTE_BLOCK) { if (data?.candidate) return; if (data?.sdp) data = { sdp: { ...data.sdp, sdp: data.sdp.sdp.replace(/a=candidate:.*\r\n/g, '') } }; }
    this.link.send({ t: 'signal', sid: side.sid, data });
  }
  tunnelSignal(side, message) {
    if (message.t === 'go') { side.paso = message.paso; clearTimeout(side.tunnelTimer); side.tunnelTimer = setTimeout(() => this.openTunnel(side), 2500); }
    if (message.t !== 'signal' || typeof message.data?.paso !== 'boolean') return false;
    if (message.data.paso) this.openTunnel(side, false); else this.closeTunnel(side); return true;
  }
  openTunnel(side, tell = true) {
    clearTimeout(side.tunnelTimer); if (side.tunnel || !side.paso || (side !== this.host && side !== this.call)) return;
    const url = new URL(this.link.server); url.pathname = '/paso';
    side.tunnel = new Tunnel({ url: url.href, sid: side.sid, key: side.paso, address: side.address, onReady: (candidate, port) => this.toSide(side, { t: 'relay', candidate, port }), onDenied: () => { this.closeTunnel(side); this.toSide(side, { t: 'relay-denied' }); } }).start();
    if (tell) this.link.send({ t: 'signal', sid: side.sid, data: { paso: true } });
  }
  closeTunnel(side) { if (!side) return; clearTimeout(side.tunnelTimer); side.tunnel?.stop(); side.tunnel = null; }
  linkState(side, value) {
    if (value === 'connected') clearTimeout(side.tunnelTimer);
    else if (value === 'lost') { if (side === this.host) side.helper?.write('r'); this.openTunnel(side); }
    else if (value === 'direct' && side.tunnel) { this.link.send({ t: 'signal', sid: side.sid, data: { paso: false } }); this.closeTunnel(side); }
  }

  // ---- Técnico ----
  // Se muestra dentro de la ventana principal (remote-page.js), sin abrir otra.
  open(window) {
    if (this.view !== window) { this.view = window; window.on('leave-full-screen', () => { this.isFull = false; this.toView({ t: 'fullscreen', on: false }); }); }
    this.link.reconnectNow();
  }
  // Al cerrar LumaCast con la X no queda una sesión abierta sin que nadie la vea.
  closeView() { if (!this.call) return; this.endCall(); this.toView({ t: 'ended', reason: 'closed' }); }
  lock(window) { window.setMenu(null); window.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); window.webContents.on('will-navigate', event => event.preventDefault()); }
  toView(message) { if (this.view && !this.view.isDestroyed()) this.view.webContents.send('remote-view-event', message); }
  state() { return { id: this.link.id, online: this.link.online, tech: this.link.tech, recents: this.recents() }; }
  get recentsFile() { return path.join(this.folder, 'remoto-equipos.json'); }
  recents() { try { const list = JSON.parse(fs.readFileSync(this.recentsFile, 'utf8')); return Array.isArray(list) ? list : []; } catch { return []; } }
  saveRecents(list) { try { fs.writeFileSync(this.recentsFile, JSON.stringify(list.slice(0, 100))); } catch { /* sin lista */ } this.toView({ t: 'state', state: this.state() }); }
  endCall() { this.closeTunnel(this.call); if (this.call?.sid) this.link.send({ t: 'end', sid: this.call.sid }); this.call = null; }
  async me() { return (this.identity ||= this.ps(facts.identityScript).then(facts.identity)); }
  async viewAsk(command, value) {
    if (command === 'state') return this.state();
    if (command === 'copy') { if (!this.link.id) throw new Error('Aún no hay ID.'); await clipboard.writeText(formatId(this.link.id)); return; }
    // Solo se entrega la ID encontrada, no el resto de lo copiado.
    if (command === 'paste') { const found = /(?<!\d)\d{3}[\s.-]?\d{3}[\s.-]?\d{3}(?!\d)/.exec(String(await clipboard.readText()).slice(0, 2000)); return found ? parseId(found[0]) : ''; }
    if (command === 'activate') { this.link.send({ t: 'tech', code: String(value || '').slice(0, 200) }); return; }
    if (command === 'status') { this.link.send({ t: 'status', ids: this.recents().map(item => item.id) }); return; }
    if (command === 'connect') {
      const id = parseId(value); if (!id) throw new Error('La ID tiene 9 números.');
      if (!this.link.online) throw new Error('Este equipo no está en línea con LumaCast. Revisa internet.');
      this.endCall(); const call = this.call = { id, ref: String(Date.now()) + Math.random() };
      const me = await this.me();
      if (this.call === call) this.link.send({ t: 'call', to: id, name: me.name || me.host, ref: call.ref });
      return;
    }
    if (command === 'end') return this.endCall();
    if (command === 'remember') {
      if (!this.call) return;
      const text = (key, max) => String(value?.[key] || '').slice(0, max), entry = { id: this.call.id, host: text('host', 60), name: text('name', 80), email: text('email', 120), os: text('os', 60), last: Date.now() };
      return this.saveRecents([entry, ...this.recents().filter(item => item.id !== entry.id)]);
    }
    if (command === 'forget') return this.saveRecents(this.recents().filter(item => item.id !== String(value)));
    if (command === 'windowed') { if (this.isFull) { this.isFull = false; this.view.setFullScreen(false); } return; }
    if (command === 'fullscreen') { this.isFull = !this.view.isFullScreen(); this.view.setFullScreen(this.isFull); return this.isFull; }
    if (command === 'analyze') {
      const id = this.call?.id, saved = this.cache.get(id);
      if (saved && !value?.force && Date.now() - saved.time < 600000) return { ...saved.result, cached: true };
      const digest = String(value?.digest || '').slice(0, 2600); if (digest.length < 40) throw new Error('Aún no hay datos suficientes del equipo.');
      const reply = await this.ai({ kind: 'analyze', system: analysis.ANALYZE_PROMPT, user: digest, maxTokens: 700 });
      const result = { ...analysis.readAnalysis(reply.text), model: reply.model, tokens: reply.tokens };
      this.cache.set(id, { time: Date.now(), result }); return result;
    }
    if (command === 'plan') {
      const digest = String(value?.digest || '').slice(0, 2600), causes = String(value?.summary || '').slice(0, 600);
      const reply = await this.ai({ kind: 'plan', system: analysis.planPrompt(), user: digest + (causes ? '\nCausa: ' + causes : ''), maxTokens: 900 });
      return { steps: analysis.readPlan(reply.text, value?.state), model: reply.model, tokens: reply.tokens };
    }
  }

  // ---- Usuario: aceptar o rechazar ----
  ring({ sid, name, from, tech }) {
    if (this.host || this.call) { this.link.send({ t: 'answer', sid, ok: false, reason: 'busy' }); return; }
    const area = screen.getPrimaryDisplay().workArea, width = 460, height = 372;
    const current = this.host = { sid, name: String(name || 'Otro equipo').slice(0, 60), from: String(from), tech: tech === true, mode: null, display: screen.getPrimaryDisplay(), samples: [], facts: null };
    const window = current.window = new BrowserWindow({ show: false, frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: false, alwaysOnTop: true, title: 'LumaCast · Solicitud de conexión remota', icon: this.icon, width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 3), webPreferences: { preload: path.join(__dirname, 'remote-preload.js'), partition: 'lumacast-remoto', nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    this.lock(window); window.setAlwaysOnTop(true, 'screen-saver');
    window.once('ready-to-show', () => { if (!window.isDestroyed()) { window.showInactive(); window.flashFrame(true); } });
    window.on('closed', () => this.endHost());
    window.webContents.on('render-process-gone', () => this.endHost());
    window.loadFile(path.join(__dirname, 'remote-host.html'));
    current.sources = this.sources();
    current.timer = setTimeout(() => { this.link.send({ t: 'answer', sid, ok: false, reason: 'timeout' }); this.endHost(false); }, RING_MS);
  }
  toHost(message) { const window = this.host?.window; if (window && !window.isDestroyed()) window.webContents.send('remote-host-event', message); }
  send(message) { this.toHost({ t: 'send', text: JSON.stringify(message) }); }
  endHost(notify = true) {
    const current = this.host; if (!current) return;
    this.host = null; clearTimeout(current.timer);
    if (notify) this.link.send(current.mode ? { t: 'end', sid: current.sid } : { t: 'answer', sid: current.sid, ok: false, reason: 'rejected' });
    current.helper?.stop(); this.closeTunnel(current);
    screen.off('display-removed', current.onDisplays || (() => {})); screen.off('display-metrics-changed', current.onDisplays || (() => {}));
    if (current.mode) this.log({ tool: 'conexion_remota', args: { tecnico: current.name, id: current.from }, ok: true, message: `Terminó la conexión remota de ${current.name}.` });
    if (!current.window.isDestroyed()) current.window.destroy();
  }
  hostLink(message) {
    if (this.tunnelSignal(this.host, message)) return;
    if (message.t === 'ended') return this.endHost(false);
    if (message.t === 'go' && this.host.mode) return this.toHost({ t: 'go', ice: message.ice });
    if (message.t === 'signal') this.toHost(message);
  }
  async hostAsk(command, value) {
    const current = this.host;
    if (command === 'state') return { name: current.name, from: current.from, tech: current.tech, code: pairCode(current.sid) };
    if (command === 'accept') {
      if (current.mode) return;
      clearTimeout(current.timer); current.mode = value === 'control' ? 'control' : 'view'; current.control = current.mode === 'control'; current.started = Date.now();
      this.log({ tool: 'conexion_remota', args: { tecnico: current.name, id: current.from, permiso: current.mode }, ok: true, message: `Aceptaste la conexión remota de ${current.name} (${current.control ? 'ver y controlar' : 'solo ver'}).` });
      // La ventana pasa a ser una barra pequeña, siempre visible para el usuario y fuera de la imagen.
      const area = current.display.workArea, width = 470, height = 58;
      current.window.setBounds({ x: Math.round(area.x + (area.width - width) / 2), y: area.y + 6, width, height });
      current.window.setContentProtection(true); current.window.setSkipTaskbar(true);
      current.onDisplays = () => { if (this.host === current) { current.display = screen.getAllDisplays().find(item => item.id === current.display.id) || screen.getPrimaryDisplay(); current.sources = this.sources(); this.displays(true); } };
      screen.on('display-removed', current.onDisplays); screen.on('display-metrics-changed', current.onDisplays);
      this.link.send({ t: 'answer', sid: current.sid, ok: true, mode: current.mode });
      current.helper = new Helper({ dry: this.testMode, onLine: line => this.helperLine(current, line) });
      setTimeout(() => { if (this.host === current) current.helper.start(); }, 50);
      return { mode: current.mode };
    }
    if (command === 'capture') { if (current.mode) await this.capture(); return; }
    if (command === 'reject') return this.endHost();
    if (command === 'end') return this.endHost();
    if (command === 'pause') { if (current.mode !== 'control') return false; current.control = !current.control; if (!current.control) current.helper.write('r'); this.sendMode(); return !current.control; }
  }
  hostTell(command, value) {
    if (!this.host?.mode) return;
    if (command === 'signal') this.signalOut(this.host, value);
    else if (command === 'link') this.linkState(this.host, value);
    else if (command === 'ready') void this.greet();
    else if (command === 'data') { let message; try { message = JSON.parse(value); } catch { return; } this.fromTech(message); }
  }
  // ---- Sesión en el equipo del usuario ----
  sendMode() { const current = this.host; this.send({ t: 'mode', mode: current.mode, control: current.control }); }
  displays(recapture = false) {
    const current = this.host, list = screen.getAllDisplays();
    this.send({ t: 'displays', current: String(current.display.id), list: list.map((item, index) => ({ id: String(item.id), name: `Pantalla ${index + 1}`, width: Math.round(item.size.width * item.scaleFactor), height: Math.round(item.size.height * item.scaleFactor) })) });
    current.rect = null; if (recapture) this.capture();
  }
  // Windows exige un gesto para compartir la pantalla: el usuario ya aceptó en esta misma ventana.
  async capture() { const window = this.host?.window; if (window && !window.isDestroyed()) await window.webContents.executeJavaScript('startCapture()', true).catch(() => {}); }
  async greet() {
    const current = this.host; if (current.greeted) return; current.greeted = true;
    this.sendMode(); this.displays();
    // Entre equipos normales: pantalla, mouse y teclado. El estado del equipo y los arreglos son solo para TI.
    if (!current.tech) { this.send({ t: 'who', who: { host: os.hostname() } }); return; }
    current.helper.write('mon ' + SAMPLE_MS);
    const [me, data] = await Promise.all([this.me().then(value => { if (this.host === current) this.send({ t: 'who', who: value }); return value; }), this.ps(facts.factsScript, 60000)]);
    if (this.host !== current || !me) return;
    current.facts = data?.error ? {} : data; this.send({ t: 'facts', facts: current.facts });
  }
  helperLine(current, line) {
    if (this.testMode && line.startsWith('D ')) this.dryLines.push(line.slice(2));
    if (this.host !== current || !line.startsWith('S ')) return;
    let sample; try { sample = JSON.parse(line.slice(2)); } catch { return; }
    current.samples = [...current.samples, sample].slice(-6);
    for (const app of sample.apps) { app.label = analysis.label(app.name); app.closable = analysis.closable(app); }
    this.send({ t: 'sample', sample, review: analysis.review(current.facts, current.samples) });
  }
  point(x, y) {
    const current = this.host; current.rect ||= screen.dipToScreenRect(null, current.display.bounds);
    const { rect } = current;
    return `m ${Math.round(rect.x + unit(x) * (rect.width - 1))} ${Math.round(rect.y + unit(y) * (rect.height - 1))}`;
  }
  fromTech(message) {
    const current = this.host, helper = current.helper;
    if (Array.isArray(message)) {
      if (!current.control) return;
      const [kind, a, b, c, d] = message;
      if (kind === 'm') helper.write(this.point(a, b));
      else if (kind === 'b') { helper.write(this.point(c, d)); helper.write(`b ${int(a, 2)} ${b ? 1 : 0}`); }
      else if (kind === 'w') { helper.write(this.point(c, d)); helper.write(`w ${int(a, 2400)} ${int(b, 2400)}`); }
      else if (kind === 'k') helper.write(`k ${Math.max(0, int(a, 254))} ${b ? 1 : 0}`);
      else if (kind === 'u') { const text = String(a).slice(0, 500); if (text) helper.write('u ' + Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).join(' ')); }
      else if (kind === 'r') helper.write('r');
      return;
    }
    if (message?.t === 'display') { const display = screen.getAllDisplays().find(item => String(item.id) === String(message.id)); if (display) { helper.write('r'); current.display = display; this.displays(true); } return; }
    if (!current.tech) return;
    if (message?.t === 'digest') return this.send({ t: 'digest', ref: message.ref, text: analysis.digest(current.facts, current.samples) });
    if (message?.t === 'diag') return void this.runDiagnosis(current);
    if (message?.t === 'act') return void this.act(current, message);
  }
  async runDiagnosis(current) {
    if (current.diagnosing) return; current.diagnosing = true;
    let result; try { result = await this.diagnose(); } catch (error) { result = { error: error.message }; }
    current.diagnosing = false; if (this.host === current) this.send({ t: 'diag', diagnosis: result });
  }
  async act(current, { ref, name, args }) {
    const reply = result => { if (this.host === current) this.send({ t: 'result', ref, ok: !!result.ok, message: String(result.message || '').slice(0, 400) }); };
    if (!current.control) return reply({ ok: false, message: 'El usuario no dio permiso de control, o lo pausó.' });
    const state = { apps: current.samples.at(-1)?.apps || [], startup: current.facts?.startup || [] };
    const action = analysis.validAction(name, args, state);
    if (!action) return reply({ ok: false, message: 'Esa acción ya no corresponde a este equipo.' });
    if (current.acting) return reply({ ok: false, message: 'Espera a que termine la acción anterior.' });
    current.acting = true; this.toHost({ t: 'doing', text: action.title });
    let result; try { result = this.testMode ? { ok: true, message: 'Simulado en modo de prueba.' } : await this.run(current, action); } catch (error) { result = { ok: false, message: error.message }; }
    current.acting = false; this.toHost({ t: 'doing', text: '' });
    this.log({ tool: 'remoto: ' + action.name, args: { ...action.args, tecnico: current.name }, ok: !!result.ok, message: `${action.title}: ${result.message}` });
    reply(result);
  }
  async run(current, { name, args }) {
    const image = psQuote(args.programa || ''), script = body => this.ps(body).then(data => ({ ok: !!data?.ok, message: data?.message || data?.error || 'Windows no respondió.' }));
    const alive = `@(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension(${image})) | Where-Object { $_.SessionId -eq (Get-Process -Id $PID).SessionId })`;
    if (name === 'cerrar') return script(`taskkill /IM ${image} /FI ('SESSION eq ' + (Get-Process -Id $PID).SessionId) 2>&1 | Out-Null; for ($i=0; $i -lt 12 -and ${alive}.Count; $i++) { Start-Sleep -Milliseconds 500 }; $left=${alive}; if (-not $left.Count) { @{ ok=$true; message='Se cerró.' } } elseif (@($left | Where-Object { $_.MainWindowHandle -ne 0 }).Count) { @{ ok=$false; message='Sigue abierto: puede estar preguntando si guardar cambios. Míralo en la pantalla.' } } else { @{ ok=$true; message='Se cerró su ventana; quedó una parte en segundo plano.' } }`);
    if (name === 'forzar_cierre') return script(`${alive} | Stop-Process -Force; Start-Sleep -Milliseconds 800; if (${alive}.Count) { @{ ok=$false; message='Windows no dejó cerrarlo: puede necesitar administrador.' } } else { @{ ok=$true; message='Se forzó el cierre.' } }`);
    if (name === 'priorizar') {
      const others = current.samples.at(-1).apps.filter(app => app.name !== args.programa && analysis.closable(app)).map(app => app.name);
      const done = await current.helper.request('foco', `${args.programa}||${others.join('|')}`); current.lowered = [args.programa, ...others];
      return done?.one ? { ok: true, message: `Quedó con prioridad; ${done.many} procesos de fondo pasaron a modo eficiente.` } : { ok: false, message: 'Windows no dejó cambiar la prioridad: el programa puede estar como administrador.' };
    }
    if (name === 'prioridad_normal') { const names = current.lowered || current.samples.at(-1).apps.filter(analysis.closable).map(app => app.name), done = await current.helper.request('normal', names.join('|')); return { ok: !!done, message: done ? 'Las prioridades volvieron a normal.' : 'No se pudo cambiar.' }; }
    if (name === 'desactivar_inicio') {
      const result = await script(`$n=${psQuote(args.nombre)}; $k='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'; if (-not (Test-Path $k)) { New-Item $k -Force | Out-Null }; $v=[byte[]](3,0,0,0) + [BitConverter]::GetBytes((Get-Date).ToFileTime()); Set-ItemProperty -LiteralPath $k -Name $n -Value $v -Type Binary; $now=(Get-Item $k).GetValue($n); @{ ok=($now -and $now[0] -eq 3); message='Ya no se abrirá con Windows.' }`);
      const item = result.ok && current.facts.startup.find(entry => entry.name === args.nombre && entry.mine); if (item) { item.enabled = false; this.send({ t: 'facts', facts: current.facts }); }
      return result;
    }
    if (name === 'energia') { const guid = args.plan === 'alto' ? '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c' : '381b4222-f694-41f0-9685-ff5bb260df2e'; return script(`powercfg /setactive ${guid} 2>&1 | Out-Null; $ok=([string](powercfg /getactivescheme)) -match '${guid}'; @{ ok=$ok; message=$(if ($ok) { 'Plan de energía cambiado.' } else { 'Este equipo no tiene ese plan, o lo administra la empresa.' }) }`); }
    if (name === 'reparar') return this.fix('reparacion_rapida', { reparaciones: [args.id] });
    if (name === 'reiniciar_servicio') return this.fix('reiniciar_servicio', { servicio: args.servicio });
    return this.fix(name, {});
  }
  dispose() { this.endCall(); this.endHost(); this.link.stop(); }
}

module.exports = { RemoteDesktop };
