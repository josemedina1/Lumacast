// Controladores y Diagnóstico con el servicio real en modo consola (otra tubería, sin instalarlo):
// lee los dispositivos, busca controladores en el Catálogo de Microsoft y en NVIDIA y hace el
// diagnóstico rápido. No descarga ni instala nada.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { _electron: electron } = require('playwright-core');
const root = path.join(__dirname, '..');
const exe = path.join(root, 'vendor', 'updates-service', 'LumaCastUpdatesService.exe');

(async () => {
  if (process.platform !== 'win32') { console.log('OK (solo Windows)'); return; }
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'lumacast-drv-'));
  await fs.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  const pipe = 'LumaCastDriversTest' + process.pid;
  const service = spawn(exe, ['--console', '--pipe', pipe, '--state', path.join(temp, 'state.json')], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
  let app;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_UPDATES_PIPE: pipe } });
    const page = await app.firstWindow(); page.setDefaultTimeout(30000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.waitForSelector('#choose-send:enabled');
    await fs.mkdir(path.join(root, 'artifacts'), { recursive: true });
    // Controladores
    await page.click('#home-fixall'); await page.click('#home-drivers'); await page.waitForSelector('#drivers:visible');
    await page.waitForFunction(() => document.querySelectorAll('#drv-list .drv-item').length > 5, null, { timeout: 60000 });
    const count = await page.$$eval('#drv-list .drv-item', items => items.length);
    const audio = page.locator('.drv-item', { hasText: 'Realtek(R) Audio' }).first();
    let searched = 'sin Realtek';
    if (await audio.count()) {
      await audio.locator('button', { hasText: 'Buscar controlador' }).click();
      await audio.locator('.drv-results').waitFor();
      await page.waitForFunction(() => !/Buscando en el Catálogo/.test(document.querySelector('.drv-results')?.textContent || ''), null, { timeout: 60000 });
      searched = (await audio.locator('.drv-results').textContent()).slice(0, 120);
      assert.match(searched, /Buscado con: HDAUDIO\\FUNC_01&VEN_10EC&DEV_/, 'busca con la Id específica, no la genérica');
    }
    let gpu = 'sin NVIDIA';
    if (await page.isVisible('#drv-gpu')) {
      await page.waitForFunction(() => !/Buscando la última/.test(document.getElementById('drv-gpu-latest').textContent), null, { timeout: 60000 });
      gpu = await page.textContent('#drv-gpu-latest');
    }
    await page.fill('#drv-filter', 'realtek');
    assert.ok(await page.$$eval('#drv-list .drv-item', items => items.length) < count, 'el buscador filtra');
    await page.fill('#drv-filter', '');
    await page.screenshot({ path: path.join(root, 'artifacts', 'controladores.png') });
    // Diagnóstico
    await page.click('#nav-toggle'); await page.click('[data-go="home-diag"]'); await page.waitForSelector('#diag:visible');
    await page.click('#diag-quick');
    await page.waitForFunction(() => document.querySelectorAll('#diag-grid .diag-card').length >= 10 && !document.getElementById('diag-quick').disabled, null, { timeout: 240000 });
    const headline = await page.textContent('#diag-headline');
    const cards = await page.$$eval('#diag-grid .diag-card h3', items => items.map(item => item.textContent));
    for (const name of ['Disco', 'Memoria RAM', 'Red e internet', 'Sonido', 'Seguridad']) assert.ok(cards.includes(name), 'falta ' + name);
    await page.screenshot({ path: path.join(root, 'artifacts', 'diagnostico.png') });
    await page.click('#diag-back'); await page.waitForSelector('#fixall:visible');
    assert.deepEqual(errors, []);
    console.log(`OK Controladores (${count} dispositivos; ${searched.replace(/\s+/g, ' ')}…; NVIDIA: ${gpu}) y Diagnóstico rápido («${headline}», ${cards.length} categorías).`);
  } finally {
    await app?.close().catch(() => {}); service.kill();
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
