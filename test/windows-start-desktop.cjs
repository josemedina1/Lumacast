// Inicio con Windows (--background): la ventana grande nunca se muestra; solo la barra flotante, en la
// esquina inferior izquierda aunque se haya movido antes. El receptor sigue oculto.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..');
const settings = role => ({ role, receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: true });

async function start(name, saved, bar) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-inicio-'));
  if (saved) await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify(saved));
  await fs.writeFile(path.join(temp, 'widget-position.json'), JSON.stringify({ x: 700, y: 300 }));
  const app = await electron.launch({ args: [root, '--tsg-test', '--background', '--user-data-dir=' + temp] });
  try {
    await app.firstWindow(); let last;
    for (let n = 0; n < 24; n++) {
      last = await app.evaluate(({ BrowserWindow, screen }) => {
        const find = file => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/' + file)), main = find('index.html'), widget = find('widget.html'), area = screen.getPrimaryDisplay().bounds;
        return { main: !!main?.isVisible() || !!main?.isMinimized(), bar: !!widget?.isVisible(), corner: !!widget && widget.getBounds().x - area.x < 40 && widget.getBounds().y > area.y + area.height * 0.8 };
      });
      assert.equal(last.main, false, name + ': la ventana no se abre');
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    assert.equal(last.bar, bar, name + ': barra flotante'); if (bar) assert.ok(last.corner, name + ': en la esquina inferior izquierda');
    if (!saved) {
      // Al abrir LumaCast, la configuración inicial sigue disponible.
      await app.evaluate(({ app: own }) => own.emit('second-instance', {}, []));
      const page = app.windows().find(item => item.url().endsWith('/index.html'));
      await page.waitForSelector('#settings-title:visible');
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(win => win.webContents.getURL().endsWith('/index.html')).isVisible()), true);
    }
  } finally { await app.close().catch(() => {}); await fs.rm(temp, { recursive: true, force: true }).catch(() => {}); }
}
(async () => {
  await start('configurado', settings('sender'), true);
  await start('sin configurar', null, true);
  await start('receptor', settings('receiver'), false);
  console.log('OK inicio con Windows: solo la barra flotante en su esquina, sin abrir la ventana.');
})().catch(error => { console.error(error); process.exitCode = 1; });
