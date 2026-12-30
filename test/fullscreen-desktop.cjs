// La barra flotante no interrumpe juegos: con un programa ajeno a pantalla completa se esconde sin
// quitarle el foco y vuelve al cerrarlo. Usa la pantalla unos segundos.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..');
(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-juego-')), game = path.join(temp, 'juego');
  await fs.mkdir(game);
  await fs.writeFile(path.join(game, 'package.json'), '{"name":"juego","main":"main.js"}');
  await fs.writeFile(path.join(game, 'main.js'), "const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>{global.win=new BrowserWindow({fullscreen:true,frame:false,backgroundColor:'#123'});win.loadURL('data:text/html,juego');global.blurs=0;win.on('blur',()=>global.blurs++);});");
  await fs.mkdir(path.join(temp, 'datos')); await fs.writeFile(path.join(temp, 'datos', 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  let app, other;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + path.join(temp, 'datos')] });
    const page = await app.firstWindow(); await page.waitForSelector('#choose-send:enabled');
    await page.click('#window-minimize');
    const bar = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(win => win.webContents.getURL().endsWith('/widget.html') && win.isVisible()));
    const until = async (value, text) => { for (let n = 0; n < 60; n++) { if (await bar() === value) return; await new Promise(resolve => setTimeout(resolve, 250)); } assert.fail(text); };
    await until(true, 'la barra aparece al minimizar');
    other = await electron.launch({ args: [game, '--user-data-dir=' + path.join(temp, 'datos-juego')] });
    await other.firstWindow(); await other.evaluate(({ app: own }) => { own.focus({ steal: true }); global.win.focus(); });
    await until(false, 'la barra se esconde con el juego');
    await other.evaluate(() => { global.blurs = 0; });
    await new Promise(resolve => setTimeout(resolve, 5000));
    const state = await other.evaluate(() => ({ full: global.win.isFullScreen(), minimized: global.win.isMinimized(), focused: global.win.isFocused(), blurs: global.blurs }));
    assert.deepEqual(state, { full: true, minimized: false, focused: true, blurs: 0 });
    assert.equal(await bar(), false);
    await other.close(); other = null;
    await until(true, 'la barra vuelve al cerrar el juego');
    console.log('OK la barra se aparta de los programas a pantalla completa, no les quita el foco y vuelve sola.');
  } finally { await other?.close().catch(() => {}); await app?.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
})().catch(error => { console.error(error); process.exitCode = 1; });
