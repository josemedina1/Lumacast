// Barra de control y grabación. Los cuadros se recortan según llegan (sin temporizadores ni lienzo), así el
// recorte casi no gasta procesador.
(() => {
  const api = window.lumaRecorder, $ = id => document.getElementById(id), FPS = 30;
  const FORMATS = ['video/mp4;codecs="avc1.640034,mp4a.40.2"', 'video/mp4;codecs="avc1.42E034,mp4a.40.2"', 'video/webm;codecs="vp9,opus"', 'video/webm;codecs="vp8,opus"'];
  // wanted: micrófono elegido ahora (puede cambiar mientras graba)
  let wanted = {}, applyMic = async () => {}, job = null, recorder = null, streams = [], context = null, writer = null, last = null, lastAt = 0, stamp = -1, beat = null, clock = null, queue = Promise.resolve(), spent = 0, since = 0, ended = false, problem = '';
  const seconds = () => (spent + (since ? performance.now() - since : 0)) / 1000;
  const label = () => { const s = Math.floor(seconds()), pad = n => String(n).padStart(2, '0'); return (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  // Envía un cuadro con la hora siempre hacia adelante.
  function put(frame, time) { stamp = Math.max(time, stamp + 1); const next = new VideoFrame(frame, { timestamp: stamp }); void writer.write(next).catch(() => next.close()); }
  async function crop(track) {
    const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 3 }).readable.getReader(), { area } = job;
    for (;;) {
      const { value: frame, done } = await reader.read(); if (done || ended) { frame?.close(); break; }
      const { x: left, y: top, width, height } = frame.visibleRect, even = value => Math.floor(value / 2) * 2;
      const rect = { x: left + even(area.x * width), y: top + even(area.y * height) }; rect.width = Math.max(16, Math.min(even(area.w * width), even(left + width - rect.x))); rect.height = Math.max(16, Math.min(even(area.h * height), even(top + height - rect.y)));
      const part = new VideoFrame(frame, { visibleRect: rect, displayWidth: rect.width, displayHeight: rect.height }); frame.close();
      put(part, part.timestamp); last?.close(); last = part; lastAt = performance.now();
    }
  }
  // Con la pantalla quieta Windows no manda cuadros: se repite el último para que el video no quede corto.
  function repeat() { if (!last || performance.now() - lastAt < 400) return; put(last, stamp + (performance.now() - lastAt) * 1000); lastAt = performance.now(); }

  async function sound(display) {
    const inputs = []; if (job.pc && display.getAudioTracks().length) inputs.push(new MediaStream(display.getAudioTracks()));
    else if (job.pc) problem = 'Windows no entregó el audio del PC: se grabó sin él.';
    const connect = async () => {
      const found = (await navigator.mediaDevices.enumerateDevices()).find(item => item.kind === 'audioinput' && ((wanted.micId && item.deviceId === wanted.micId) || (wanted.micName && item.label === wanted.micName)));
      const mic = await navigator.mediaDevices.getUserMedia({ audio: { ...(found ? { deviceId: { exact: found.deviceId } } : {}), echoCancellation: job.pc, noiseSuppression: true, autoGainControl: true } }); streams.push(mic); return mic;
    };
    // Siempre hay pista de sonido: así el micrófono se puede activar aunque se haya empezado sin él.
    context = new AudioContext({ sampleRate: 48000 }); const out = context.createMediaStreamDestination();
    for (const stream of inputs) context.createMediaStreamSource(stream).connect(out);
    // Encender, silenciar o cambiar de micrófono sin cortar el video. Los cambios van en fila.
    const MIC_PROBLEM = 'No se pudo usar el micrófono. Revisa el permiso en Configuración de Windows → Privacidad y seguridad → Micrófono.';
    let mic = null, node = null, using = '', line = Promise.resolve(); const gain = context.createGain(); gain.connect(out);
    applyMic = () => (line = line.then(async () => {
      if (ended) return; const key = (wanted.micId || '') + '|' + (wanted.micName || '');
      gain.gain.value = wanted.mic && mic && key === using ? 1 : 0; if (!wanted.mic || (mic && key === using)) return;
      try { const next = await connect(); node?.disconnect(); mic?.getTracks().forEach(track => track.stop()); mic = next; using = key; node = context.createMediaStreamSource(mic); node.connect(gain); gain.gain.value = wanted.mic ? 1 : 0; if (problem === MIC_PROBLEM) problem = ''; }
      catch { gain.gain.value = 0; problem = MIC_PROBLEM; void api.setOptions({ mic: false }); }
    }));
    await applyMic();
    await context.resume(); return out.stream.getAudioTracks();
  }
  async function start() {
    job = await api.job(); wanted = { ...wanted, ...job }; api.onOptions(options => { wanted = options; void applyMic(); }); $('stop').onclick = () => void stop(); api.onStop(() => void stop());
    const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: FPS, max: FPS } }, audio: job.pc ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false }); streams.push(display);
    const audio = await sound(display), track = display.getVideoTracks()[0];
    for (let left = job.wait; left > 0 && !ended; left--) { $('time').textContent = 'Empieza en ' + left + '…'; await wait(1000); }
    if (ended) return;
    const generator = new MediaStreamTrackGenerator({ kind: 'video' }); writer = generator.writable.getWriter(); void crop(track).catch(error => fail(error)); track.onended = () => { problem ||= 'La pantalla que se grababa se desconectó. Se guardó lo que alcanzó a grabar.'; void stop(); };
    for (let i = 0; i < 100 && !last; i++) await wait(50); if (!last) throw new Error('Windows no entregó la imagen de la pantalla.');
    const mimeType = FORMATS.find(type => MediaRecorder.isTypeSupported(type)); if (!mimeType) throw new Error('Este equipo no puede grabar video.');
    const { width, height } = last.visibleRect; recorder = new MediaRecorder(new MediaStream([generator, ...audio]), { mimeType, videoBitsPerSecond: Math.round(Math.max(2.5e6, Math.min(16e6, width * height * 3.2))), audioBitsPerSecond: 160000 });
    recorder.ondataavailable = ({ data }) => { if (data.size) queue = queue.then(async () => api.chunk(await data.arrayBuffer())).catch(error => fail(error)); }; recorder.onerror = event => fail(event.error || new Error('El video se cortó.'));
    await api.begin(mimeType.startsWith('video/mp4') ? 'mp4' : 'webm'); recorder.start(1000); since = performance.now(); beat = setInterval(repeat, 250);
    document.body.classList.add('recording'); $('stop').textContent = 'Detener'; $('stop').title = 'Detener y guardar (Ctrl + Alt + R)'; $('pause').hidden = false; $('time').textContent = label(); clock = setInterval(() => { $('time').textContent = label(); }, 250);
    $('pause').onclick = () => {
      if (recorder.state === 'recording') { recorder.pause(); spent += performance.now() - since; since = 0; } else { recorder.resume(); since = performance.now(); }
      const paused = !since; document.body.classList.toggle('recording', !paused); document.body.classList.toggle('paused', paused); $('pause').textContent = paused ? 'Continuar' : 'Pausar'; void api.phase(paused ? 'paused' : 'recording');
    };
  }
  function close() { clearInterval(beat); clearInterval(clock); for (const stream of streams) stream.getTracks().forEach(track => { track.onended = null; track.stop(); }); void context?.close().catch(() => {}); }
  async function stop() {
    if (ended) return; if (!recorder) { ended = true; close(); return void api.end(0, ''); }
    lastAt -= 400; repeat(); ended = true; if (since) spent += performance.now() - since; since = 0; clearInterval(clock); $('time').textContent = 'Guardando…'; for (const button of document.querySelectorAll('button')) button.disabled = true; void api.phase('saving');
    if (recorder.state !== 'inactive') await new Promise(resolve => { recorder.onstop = resolve; recorder.stop(); });
    await queue; close(); void api.end(seconds(), problem);
  }
  function fail(error) { if (ended && !recorder) return; const text = String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); ended = true; close(); void queue.catch(() => {}).then(() => api.end(seconds(), 'La grabación se detuvo: ' + text)); }
  LumaRecControls({ host: $('rec-controls'), api, closed: () => { document.body.classList.remove('below'); void api.menu(0); }, place: async menu => { const { below } = await api.menu(menu.offsetHeight + 8); document.body.classList.toggle('below', below); } });
  start().catch(fail);
})();
