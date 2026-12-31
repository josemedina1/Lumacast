// Transcripción de extremo a extremo con el motor real: una voz de Windows en español entra por un
// micrófono de prueba; después un archivo, el audio del PC, guardar, resumir (IA de prueba) y borrar.
const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process'), { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..'), sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, label, timeout = 20000) { const end = Date.now() + timeout; while (Date.now() < end) { const value = await check(); if (value) return value; await sleep(100); } throw new Error('Tiempo agotado: ' + label); }
(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-voz-')), wav = path.join(temp, 'Reunión de ventas.wav'), saved = path.join(temp, 'texto.txt'), asked = [];
  const voice = execFileSync('powershell.exe', ['-NoProfile', '-Command', "Add-Type -A System.Speech; $v=New-Object System.Speech.Synthesis.SpeechSynthesizer; $e=$v.GetInstalledVoices() | ? { $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'es' } | select -First 1; if ($e) { $v.SelectVoice($e.VoiceInfo.Name); $v.SetOutputToWaveFile($env:OUT); $v.Speak('Buenos d' + [char]237 + 'as a todos. Hoy vamos a revisar el presupuesto del proyecto y las tareas pendientes.'); $v.Dispose(); 'ok' }"], { env: { ...process.env, OUT: wav }, encoding: 'utf8' }).trim();
  if (voice !== 'ok') { console.log('Transcripción: omitida (este Windows no tiene voz en español)'); return; }
  const mock = http.createServer((request, response) => { let body = ''; request.on('data', part => { body += part; }).on('end', () => { if (request.method === 'GET') return response.end('{"data":[]}'); asked.push(JSON.parse(body)); response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '{"resumen":"Se revisará el presupuesto.","acuerdos":[],"tareas":["Revisar pendientes"]}' } }], usage: { prompt_tokens: 9, completion_tokens: 9 } })); }); });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  fs.writeFileSync(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  const app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp, '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + wav], env: { ...process.env, LUMACAST_VOICE_SAVE: saved, LUMACAST_AI_MOCK: `http://127.0.0.1:${mock.address().port}/` } });
  try {
    const page = await app.firstWindow(); page.setDefaultTimeout(15000); const problems = []; page.on('pageerror', error => problems.push(error.message)); page.on('console', message => { if (message.type() === 'error') problems.push(message.text()); });
    await page.waitForSelector('#choose-send:enabled'); await page.click('#home-voice'); await page.waitForSelector('#voice-start:enabled'); assert.equal(await page.inputValue('#voice-lang'), 'auto'); await page.screenshot({ path: path.join(root, 'artifacts', 'voz-inicio.png') });
    // Sin «Empezar» nadie puede abrir el micrófono.
    assert.equal(await page.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'abierto', error => error.name)), 'NotAllowedError');
    const text = () => page.textContent('#voice-lines');
    await page.click('#voice-start'); await page.waitForSelector('#voice-stop:visible', { timeout: 30000 });
    await waitFor(async () => /\S/.test(await page.textContent('#voice-partial')), 'texto en vivo'); await page.screenshot({ path: path.join(root, 'artifacts', 'voz-vivo.png') });
    await waitFor(async () => /presupuesto del proyecto/i.test(await text()), 'frase', 30000);
    await page.click('#voice-pause'); await waitFor(async () => (await page.textContent('#voice-headline')) === 'En pausa', 'pausa'); await page.click('#voice-pause');
    await page.click('#voice-stop'); await waitFor(async () => (await page.textContent('#voice-headline')) === 'Transcripción guardada', 'fin', 40000);
    // El micrófono de prueba repite la voz y puede empezar a mitad de la frase.
    assert.match(await text(), /presupuesto del proyecto y las tareas pendientes/i); assert.equal(await app.evaluate(() => global.lumaTestVoice.child), null, 'el motor se cierra'); assert.equal(await page.locator('#voice-saved li').count(), 1);
    await page.fill('#voice-title', 'Ventas'); await page.press('#voice-title', 'Tab'); await waitFor(async () => /Ventas/.test(await page.textContent('#voice-saved')), 'nombre');
    await page.click('#voice-save'); await waitFor(() => fs.existsSync(saved), 'archivo de texto'); assert.match(fs.readFileSync(saved, 'utf8'), /^\ufeffVentas\r\n[^]*\[00:0\d\] \S/);
    await page.click('#voice-summary'); await waitFor(async () => /Se revisará/.test(await page.textContent('#voice-ai')), 'resumen'); assert.equal(asked.length, 1); await page.screenshot({ path: path.join(root, 'artifacts', 'voz-guardada.png') });
    // Un archivo grabado.
    await page.setInputFiles('#voice-file', wav); await waitFor(async () => (await page.inputValue('#voice-title')) === 'Reunión de ventas' && (await page.textContent('#voice-headline')) === 'Transcripción guardada', 'archivo', 40000);
    assert.match(await text(), /Buenos días a todos\. Hoy vamos a revisar el presupuesto del proyecto y las tareas pendientes\./i); assert.equal(await page.locator('#voice-saved li').count(), 2);
    // Audio del PC: Windows lo entrega y llega al motor (aquí en silencio).
    await page.uncheck('#voice-mic'); await page.check('#voice-pc'); await page.click('#voice-start'); await page.waitForSelector('#voice-stop:visible', { timeout: 30000 });
    if (process.env.LUMACAST_VOICE_PLAY) { await app.evaluate(async ({ BrowserWindow }, data) => { const w = global.lumaTestPlayer = new BrowserWindow({ show: false, webPreferences: { autoplayPolicy: 'no-user-gesture-required' } }); await w.loadURL('about:blank'); await w.webContents.executeJavaScript(`{const a=new Audio('data:audio/wav;base64,${data}');a.volume=0.2;a.play();1}`); }, fs.readFileSync(wav, 'base64')); await waitFor(async () => /presupuesto/i.test(await text()), 'voz del PC', 40000); console.log('Audio del PC:', await text()); }
    await waitFor(() => app.evaluate(() => global.lumaTestVoice.current.seconds > 1.4), 'audio del PC'); await page.click('#voice-stop'); await page.waitForSelector('#voice-start:enabled', { timeout: 30000 });
    const count = await page.locator('#voice-saved li').count(), remove = page.locator('#voice-saved li button').last(); await remove.click(); assert.equal(await page.locator('#voice-saved li').count(), count); await remove.click(); await waitFor(async () => (await page.locator('#voice-saved li').count()) === count - 1, 'borrar');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); assert.deepEqual(problems, []); console.log('Transcripción: OK');
  } catch (error) { for (const page of app.windows()) await page.screenshot({ path: path.join(root, 'artifacts', 'voz-error.png') }).catch(() => {}); throw error; } finally {
    await app.evaluate(({ app: self }) => self.exit(0)).catch(() => {}); mock.close(); await sleep(500); fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
})().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
