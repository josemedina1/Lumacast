// Avatar flotante con el cursor real: moverlo rápido y soltarlo NO lo lanza; un golpe brusco al
// soltar sí (vuela al costado y queda pegado). Sacudirlo: reclama en 1 a 2 s y cada mensaje queda
// al menos 2 s a la vista. Mueve el cursor real de Windows (lo deja donde estaba al terminar).
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { _electron: electron } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const cursorNow = () => execFileSync(psExe, ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $p=[System.Windows.Forms.Cursor]::Position; "$($p.X),$($p.Y)"']).toString().trim().split(',').map(Number);
const cursor = (x, y) => execFileSync(psExe, ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x},${y})`]);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, label, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await sleep(60); }
  throw new Error('Tiempo agotado: ' + label);
}
// Recorre puntos [x, y, ms desde el inicio] con el cursor real. Avisa «GO» al empezar a moverse y
// «MARK» al pasar por el punto marcado (4.º valor true). Devuelve { started, marked, done }.
function glide(points) {
  const list = points.map(([x, y, t, mark]) => `@(${Math.round(x)},${Math.round(y)},${Math.round(t)},${mark ? 1 : 0})`).join(',');
  const script = `Add-Type -AssemblyName System.Windows.Forms; $pts=@(${list}); [Console]::Out.WriteLine('GO'); [Console]::Out.Flush(); $sw=[Diagnostics.Stopwatch]::StartNew(); foreach($p in $pts){ while($sw.ElapsedMilliseconds -lt $p[2]){ Start-Sleep -Milliseconds 1 }; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($p[0],$p[1]); if($p[3] -eq 1){ [Console]::Out.WriteLine('MARK'); [Console]::Out.Flush() } }`;
  const child = spawn(psExe, ['-NoProfile', '-Command', script]);
  let resolveStart, resolveMark;
  const started = new Promise(resolve => { resolveStart = resolve; }), marked = new Promise(resolve => { resolveMark = resolve; });
  child.stdout.on('data', chunk => { const text = String(chunk); if (text.includes('GO')) resolveStart(Date.now()); if (text.includes('MARK')) resolveMark(Date.now()); });
  const done = new Promise(resolve => child.on('exit', resolve));
  return { started, marked, done };
}
// Línea de a hasta b en `ms`, con velocidad speed(f) (f de 0 a 1) relativa; un punto cada 8 ms.
function line(a, b, start, ms, speed = () => 1, mark = null) {
  const steps = Math.max(1, Math.round(ms / 8)), weights = Array.from({ length: steps }, (_, i) => speed((i + 0.5) / steps));
  const total = weights.reduce((s, w) => s + w, 0);
  let done = 0;
  return weights.map((w, i) => { done += w; const f = done / total; return [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, start + (i + 1) * (ms / steps), mark !== null && i === Math.round(steps * mark)]; });
}

(async () => {
  const temp = await fsp.mkdtemp(path.join(os.tmpdir(), 'lumacast-throw-'));
  await fsp.writeFile(path.join(temp, 'settings.json'), JSON.stringify({ role: 'sender', receiverHost: '127.0.0.1', quality: 'balanced', autoStartReceiver: false }));
  const saved = cursorNow();
  let app;
  try {
    app = await electron.launch({ args: [root, '--tsg-test', '--user-data-dir=' + temp] });
    const page = await app.firstWindow(); page.setDefaultTimeout(15000);
    await page.waitForSelector('#choose-send:enabled');
    const opened = app.waitForEvent('window');
    await page.click('#window-minimize');
    const widget = await opened; await widget.waitForLoadState('domcontentloaded');
    const info = () => app.evaluate(({ BrowserWindow, screen }) => {
      const find = file => BrowserWindow.getAllWindows().find(item => item.webContents.getURL().endsWith('/' + file));
      const w = find('widget.html'), shout = find('shout.html');
      return { bounds: w.getBounds(), work: screen.getPrimaryDisplay().workArea, display: screen.getPrimaryDisplay().bounds, shout: !!shout && shout.isVisible() };
    });
    await waitFor(async () => (await info()).bounds.width > 0, 'burbuja visible');
    const stageHas = name => widget.evaluate(n => document.getElementById('stage').classList.contains(n), name);
    const { work } = await info();
    const center = { x: Math.round(work.x + work.width / 2), y: Math.round(work.y + work.height / 2) };
    // Deja el avatar flotando en el centro de la pantalla.
    await app.evaluate((_, c) => { const w = global.lumaTestWidget; w.bar = { x: c.x - 22, y: c.y - 20 }; w.touch(); w.place(); }, center);
    await waitFor(async () => (await info()).bounds.width === 60, 'avatar flotando');
    // Tomarlo: el cursor real sobre el avatar y el clic (simulado) dentro de la ventana.
    const grab = async () => {
      const b = (await info()).bounds;
      cursor(b.x + 30, b.y + 30);
      await widget.mouse.move(30, 30); await widget.mouse.down(); await widget.mouse.move(40, 32, { steps: 3 });
      await waitFor(() => stageHas('dragging'), 'arrastre iniciado');
      return { x: b.x + 30, y: b.y + 30 };
    };
    const release = async () => {
      await widget.mouse.up();
      await sleep(120);
      if (await stageHas('dragging')) await widget.evaluate(() => document.getElementById('bar').dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true })));
      await waitFor(async () => !(await stageHas('dragging')), 'soltado');
    };
    const back = async () => {
      await app.evaluate((_, c) => { const w = global.lumaTestWidget; w.stuck = null; w.send('widget-data', { stuck: null }); w.bar = { x: c.x - 22, y: c.y - 20 }; w.place(); }, center);
      await sleep(500);
    };
    const results = [];

    // 1) Moverlo rápido a un lugar, detenerse y soltar: queda ahí.
    {
      const from = await grab(), to = { x: from.x + 500, y: from.y + 60 };
      const run = glide(line(from, to, 0, 220));
      await run.done; await sleep(350); await release();
      await sleep(700);
      const b = (await info()).bounds;
      assert.equal(await stageHas('stuck'), false, 'Rápido y detenido: no se lanza');
      assert.ok(Math.abs(b.x + 30 - to.x) <= 6, 'Queda donde se soltó ' + JSON.stringify({ b, to }));
      results.push('rápido y detenido: queda');
      await back();
    }
    // 2) Moverlo rápido frenando hasta el lugar y soltar al llegar: queda ahí.
    {
      const from = await grab(), to = { x: from.x + 520, y: from.y - 40 };
      const run = glide(line(from, to, 0, 420, f => 1.6 - 1.5 * f, 0.97));
      await run.marked; await release(); await run.done;
      await sleep(700);
      const b = (await info()).bounds;
      assert.equal(await stageHas('stuck'), false, 'Frenando al llegar: no se lanza');
      assert.ok(Math.abs(b.x + 30 - to.x) <= 40, 'Queda cerca de donde se soltó ' + JSON.stringify({ b, to }));
      results.push('rápido frenando: queda');
      await back();
    }
    // 3) Golpe brusco hacia la derecha y soltarlo en pleno movimiento: vuela al costado y se pega.
    {
      // Empieza a la izquierda para que siga moviéndose (sin llegar al borde) cuando se suelta.
      await app.evaluate((_, x) => { const w = global.lumaTestWidget; w.bar = { x: x - 22, y: w.bar.y }; w.place(); }, work.x + 140);
      await sleep(400);
      const from = await grab(), mid = { x: from.x + 30, y: from.y }, far = { x: work.x + work.width - 40, y: from.y + 20 };
      // ~4 px/ms: un golpe brusco (moverla rápido para acomodarla anda por 1 a 2 px/ms).
      const points = [...line(from, mid, 0, 150), ...line(mid, far, 150, Math.round((far.x - mid.x) / 4), () => 1, 0.3)];
      const run = glide(points);
      await run.marked; await release(); await run.done;
      await waitFor(() => stageHas('stuck'), 'lanzado y pegado al costado', 4000).catch(async error => {
        const drop = await app.evaluate(() => global.lumaTestWidget.lastDrop);
        console.error(JSON.stringify({ now: drop?.now, thrown: drop?.thrown, samples: drop?.samples?.map(s => [Math.round(s.t - drop.now), s.x, s.y]) }));
        throw error;
      });
      const b = (await info()).bounds, d = (await info()).display;
      assert.ok(b.x + b.width >= d.x + d.width - 2, 'Pegado al borde derecho ' + JSON.stringify(b));
      results.push('golpe brusco: lanzado');
      await back();
    }
    // 4) Sacudirlo ~1,6 s: reclama en 1 a 2 s y el mensaje queda al menos 2 s a la vista.
    {
      const from = await grab();
      const points = [];
      for (let i = 0; i < 16; i++) points.push([from.x + (i % 2 ? 90 : -90), from.y + (i % 2 ? 10 : -10), (i + 1) * 100, i === 15]);
      const run = glide(points);
      const go = await run.started;
      let shownAt = null, hiddenAt = null, stoppedAt = null;
      run.marked.then(t => { stoppedAt = t; });
      const end = Date.now() + 7000;
      while (Date.now() < end) {
        const visible = (await info()).shout;
        if (visible && !shownAt) shownAt = Date.now();
        if (!visible && shownAt) { hiddenAt = Date.now(); break; }
        await sleep(40);
      }
      await run.done; await release();
      assert.ok(shownAt, 'Reclama al sacudirlo');
      const react = shownAt - go;
      // GO se avisa antes de que PowerShell mueva el cursor: se descuentan ~150 ms de arranque.
      assert.ok(react <= 2300, 'Reacciona en 1 a 2 s: ' + react + ' ms');
      assert.ok(hiddenAt && hiddenAt - shownAt >= 1900, 'El mensaje queda 2 s a la vista: ' + (hiddenAt - shownAt) + ' ms');
      results.push(`sacudida: reclama a los ${react} ms, visible ${hiddenAt - shownAt} ms (dejó de sacudir a los ${stoppedAt ? stoppedAt - go : '?'} ms)`);
    }
    console.log('OK lanzar y sacudir con el cursor real: ' + results.join('; '));
  } finally {
    try { cursor(saved[0], saved[1]); } catch {}
    if (app) await app.close().catch(() => {});
    await fsp.rm(temp, { recursive: true, force: true }).catch(() => {});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
