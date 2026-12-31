// Conexión remota con la red directa bloqueada: la imagen y el control pasan por el respaldo, siguen
// cifrados, se recuperan de un corte y se mide el retraso. Con LUMACAST_REMOTE_REAL usa la central publicada.
const assert = require('node:assert/strict'), fsp = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core'), startHub = require('./remote-hub.cjs');
const root = path.resolve(__dirname, '..'), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), apps = [], temps = [];
async function waitFor(check, label, timeout = 20000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await check(); if (value) return value; await sleep(100); } throw new Error('Tiempo agotado: ' + label); }
(async () => {
  const hub = await startHub(), server = process.env.LUMACAST_REMOTE_REAL || hub.url;
  const launch = async name => {
    const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumacast-paso-' + name + '-')); temps.push(temp); await fsp.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
    const app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_REMOTE_SERVER: server, LUMACAST_REMOTE_BLOCK: '1' } }); apps.push(app); const page = await app.firstWindow(); await page.waitForSelector('#choose-send:enabled'); return { app, page };
  };
  const began0 = Date.now(), stamp = console.log; console.log = (...a) => stamp(Math.round((Date.now() - began0) / 1000) + ' s', ...a);
  try {
    const [one, host] = await Promise.all([launch('a'), launch('b')]), id = await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.link.id), 'ID', 40000);
    const view = await require('./remote-frame.cjs')(one.page); view.on('pageerror', error => console.log('ERROR ventana:', error.message)); await waitFor(() => view.evaluate(() => typeof state !== 'undefined' && state?.online), 'en línea', 40000);
    const asked = host.app.waitForEvent('window', { predicate: page => page.url().endsWith('/remote-host.html') }); await view.fill('#other-id', id); await view.click('#go'); const ask = await asked; await ask.waitForSelector('#control:enabled'); const began = Date.now(); await ask.click('#control');
    await view.waitForFunction(() => document.getElementById('video').videoWidth > 300 && document.getElementById('wait').hidden, null, { timeout: 30000 }); console.log('Imagen por el respaldo en', Date.now() - began, 'ms');
    await waitFor(async () => /por servidor de paso/.test(await view.textContent('#link-chip')), 'indicador');
    await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.host.helper.ready), 'ayudante'); await view.evaluate(() => { control.send(JSON.stringify(['k', 65, 1])); }); await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.dryLines.some(line => line.replace('admin ', '') === 'k 65 1')), 'control');
    // Video generado con la hora dibujada en barras: mide el camino completo aunque Windows esté bloqueado.
    await ask.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 1600; c.height = 900; const x = c.getContext('2d'); let k = 0;
      const draw = () => { const n = Date.now() % 16777216; k++; x.fillStyle = '#eee'; x.fillRect(0, 0, 1600, 900); x.fillStyle = '#123'; x.font = '18px Segoe UI'; for (let i = 0; i < 34; i++) x.fillText('Fila ' + (i + (k >> 1)) + ' texto que se desplaza como una lista larga de una planilla '.repeat(2), 20, 230 + i * 20 - k % 20); for (let i = 0; i < 24; i++) { x.fillStyle = (n >> i) & 1 ? '#fff' : '#000'; x.fillRect(i * 60, 0, 60, 200); } };
      draw(); setInterval(draw, 33); stream = c.captureStream(30); await sender.replaceTrack(stream.getVideoTracks()[0]); await tune();
    });
    const measure = () => view.evaluate(async () => {
      const reader = new MediaStreamTrackProcessor({ track: peer.getReceivers().find(item => item.track.kind === 'video').track.clone() }).readable.getReader(), x = new OffscreenCanvas(1440, 1).getContext('2d', { willReadFrequently: true }), delays = [], end = performance.now() + 6000;
      while (performance.now() < end) { const { value: v, done } = await Promise.race([reader.read(), new Promise(r => setTimeout(() => r({ done: true }), 3000))]); if (done) break; const now = Date.now() % 16777216, scale = v.displayWidth / 1600; x.drawImage(v, 0, 100 * scale, 1440 * scale, 1, 0, 0, 1440, 1); v.close(); const data = x.getImageData(0, 0, 1440, 1).data; let n = 0; for (let i = 0; i < 24; i++) if (data[(i * 60 + 30) * 4] > 128) n |= 1 << i; if (now - n >= 0 && now - n < 5000) delays.push(now - n); }
      void reader.cancel(); delays.sort((a, b) => a - b); return { ...session.stats, cuadros: Math.round(delays.length / 6), mediana: delays[delays.length >> 1], p95: delays[Math.floor(delays.length * 0.95)] };
    });
    const count = () => hub.stats.messages || 0; let before;
    await sleep(6000); before = count(); const flow = await measure(); console.log('Mensajes por segundo', Math.round((count() - before) / 6)); console.log('Retraso por el respaldo', JSON.stringify(flow)); console.log('Descartados', await host.app.evaluate(() => global.lumaTestRemote.host.tunnel.dropped));
    // Un corte de 14 s: avisa, vuelve solo y el control sigue.
    await host.app.evaluate(() => { const tunnel = global.lumaTestRemote.host.tunnel, connect = tunnel.connect; tunnel.connect = () => {}; tunnel.ws.terminate(); setTimeout(() => { tunnel.connect = connect; tunnel.connect(); }, 14000); });
    await waitFor(async () => (await view.isVisible('#wait')) && /Reconectando/.test(await view.textContent('#wait')), 'aviso de corte'); await waitFor(async () => !(await view.isVisible('#wait')), 'vuelve solo', 40000); console.log('Se recupera del corte');
    await view.evaluate(() => { control.send(JSON.stringify(['k', 66, 1])); }); await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.dryLines.includes('admin k 66 1')), 'control total tras el corte');
    if (!process.env.LUMACAST_REMOTE_REAL) { assert.ok(hub.stats.bytes > 100000); assert.ok(!hub.stats.sample.some(data => data.includes('["k"') || data.includes('"displays"')), 'el respaldo solo ve datos cifrados'); assert.ok(flow.mediana < 350 && flow.cuadros >= 12, 'fluida: ' + JSON.stringify(flow)); }
    // Cambiar de herramienta no corta la sesión; pantalla completa muestra solo el equipo remoto.
    await one.page.evaluate(() => show('home')); assert.equal(await one.page.textContent('#home-remote p'), 'Sesión abierta: toca para volver'); await one.page.click('#home-remote'); assert.equal(await view.evaluate(() => peer.connectionState), 'connected');
    await one.page.screenshot({ path: path.join(root, 'artifacts', 'remoto-dentro.png') });
    const isFull = () => one.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(w => w.webContents.getURL().endsWith('/index.html') && w.isFullScreen()));
    console.log('Vuelve a la sesión'); await view.click('#full'); await waitFor(isFull, 'pantalla completa'); console.log('Pantalla completa'); assert.equal(await one.page.isVisible('.window-bar'), false); await one.page.screenshot({ path: path.join(root, 'artifacts', 'remoto-completa.png') }); await view.click('#full'); console.log('Pide salir'); await waitFor(async () => !(await isFull()), 'salir'); console.log('Sale'); assert.equal(await one.page.isVisible('.window-bar'), true);
    if (process.env.LUMACAST_REMOTE_REAL) await view.click('#hang'); else { /* La ventana se oculta: sin dibujo no sirven las esperas de Playwright, se consulta el estado. */ await one.page.evaluate(() => { setTimeout(() => document.getElementById('window-close').click(), 0); }); await waitFor(() => view.evaluate(() => !session && !document.getElementById('start').hidden), 'fin al cerrar'); console.log('Cerrar con la X termina la sesión'); } await waitFor(() => host.app.evaluate(() => global.lumaTestRemote.host === null), 'fin'); await waitFor(() => one.app.evaluate(() => !global.lumaTestRemote.call), 'fin aquí'); console.log('Conexión por el respaldo: OK');
  } catch (error) { for (const app of apps) for (const page of app.windows()) if (page.url().includes('remote-')) await page.screenshot({ path: path.join(root, 'artifacts', 'paso-error-' + path.basename(page.url(), '.html') + '.png') }).catch(() => {}); throw error; } finally {
    for (const app of apps) await app.evaluate(({ app: self }) => self.exit(0)).catch(() => {}); hub.close(); await sleep(500); for (const temp of temps) await fsp.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
  }
})().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
