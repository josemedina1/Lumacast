// Página SAP con carpetas simuladas: la clave guardada con otro nombre se detecta, se arregla y queda en verde.
const assert = require('node:assert/strict'); const fsp = require('node:fs/promises'); const os = require('node:os'); const path = require('node:path');
const { _electron: electron } = require('playwright-core'); const root = path.resolve(__dirname, '..');
(async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumacast-sap-')), pf = path.join(temp, 'pf'), conf = path.join(pf, 'SAP', 'SAP Business One', 'Conf'), logs = path.join(temp, 'local', 'SAP', 'SAP Business One', 'Log', 'BusinessOne');
  await fsp.mkdir(conf, { recursive: true }); await fsp.mkdir(logs, { recursive: true });
  await fsp.writeFile(path.join(conf, 'b1-local-machine.xml'), '<leaf name="SLDAddress" type="String"><value>SRV-PRUEBA:40000</value></leaf>');
  await fsp.writeFile(path.join(logs, 'Client.b1logger.1.log.csv'), new Date().toISOString().slice(0, 10) + '  09:00:00.1\tSys\tErr\tE\tTec\tSSL peer certificate or SSH remote key was not OK');
  await fsp.writeFile(path.join(temp, 'mock.cjs'), `global.sapFixed = false; module.exports = { env: { ProgramFiles: ${JSON.stringify(pf)}, LOCALAPPDATA: ${JSON.stringify(path.join(temp, 'local'))} }, probe: async () => ({ open: true, ip: '10.0.0.5' }), connect: async () => { global.sapFixed = true; return { ok: true }; },
    ps: async script => /results =/.test(script) ? { results: [...script.match(/in @\\((.*?)\\)\\)/)[1].matchAll(/'([^']+)'/g)].map(m => ({ path: m[1], ms: 4, code: global.sapFixed || m[1].includes('10.0.0.5') ? 0 : 1326 })) } : { sap: true, hosts: [{ host: 'SRV-PRUEBA', fixed: '10.0.0.5', dns: ['10.0.0.5'], saved: global.sapFixed }], addons: [{ name: 'Libros Legales', configured: false, writable: false }] } };`);
  await fsp.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  const app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp], env: { ...process.env, LUMACAST_SAP_MOCK: path.join(temp, 'mock.cjs') } });
  try {
    const page = await app.firstWindow(); page.setDefaultTimeout(12000); const problems = []; page.on('pageerror', error => problems.push(error.message)); page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
    await page.waitForSelector('#choose-send:enabled'); await page.click('#home-fixall'); await page.click('#home-sap'); await page.waitForSelector('[data-problem=cred-name]');
    assert.match(await page.textContent('#sap-server'), /SRV-PRUEBA/); assert.equal(await page.$eval('#sap-folders .sap-dot', dot => dot.dataset.state), 'error'); assert.match(await page.textContent('#sap-errors'), /certificado/);
    await page.screenshot({ path: path.join(root, 'artifacts', 'sap-problema.png'), fullPage: true });
    await page.click('[data-problem=cred-name] .sap-fix'); await page.waitForFunction(() => document.querySelector('#sap-folders .sap-dot').dataset.state === 'ok'); assert.equal(await page.$('[data-problem=cred-name]'), null); assert.ok(await page.$('[data-problem=addon]'));
    await page.fill('#sap-path', 'C:\\mala'); await page.click('#sap-add button'); await page.waitForFunction(() => /ruta completa/.test(document.getElementById('sap-message').textContent));
    await page.fill('#sap-path', '\\\\SRV-PRUEBA\\Anexos'); await page.click('#sap-add button'); await page.waitForFunction(() => document.querySelectorAll('#sap-folders .sap-dot[data-state=ok]').length === 2);
    await page.fill('#sap-text', 'La ruta especificada en parametrizaciones generales/Via acceso/Carpeta de anexo, no es valida'); await page.click('#sap-explain button'); await page.waitForFunction(() => /carpeta de anexos no responde/.test(document.getElementById('sap-answer').textContent));
    await page.screenshot({ path: path.join(root, 'artifacts', 'sap-bien.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); await page.click('#sap-back'); await page.waitForSelector('#fixall:not([hidden])'); assert.deepEqual(problems, []); console.log('SAP: OK');
  } finally { await app.evaluate(({ app: it }) => it.exit(0)).catch(() => {}); await fsp.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {}); }
})().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
