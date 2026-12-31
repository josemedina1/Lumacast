// Página Transcripción: escucha el micrófono y el audio del PC, y muestra el texto en vivo.
window.LumaVoice = (() => {
  let view = null, sound = null, working = false, cancelled = false, heard = 0, loud = 0;
  const NAMES = { mic: 'Yo', pc: 'Reunión' };
  const make = (tag, text = '', className = '') => { const element = document.createElement(tag); if (text) element.textContent = text; if (className) element.className = className; return element; };
  const clock = seconds => { const s = Math.floor(seconds || 0), pad = n => String(n).padStart(2, '0'); return (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60); };
  const when = time => new Date(time).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const say = text => { $('voice-message').textContent = text; };
  const live = () => ['listening', 'paused'].includes(view?.phase), idle = () => view?.phase === 'idle' && !working;
  const explain = error => {
    if (error?.name === 'NotAllowedError') return 'Windows no dejó usar el micrófono. Revisa Configuración de Windows → Privacidad y seguridad → Micrófono → «Permitir que las aplicaciones de escritorio accedan al micrófono».';
    if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'No se encontró ese micrófono. Conéctalo o elige otro.';
    if (error?.name === 'NotReadableError') return 'Otro programa está usando el micrófono de forma exclusiva. Ciérralo e intenta de nuevo.';
    if (error?.name === 'EncodingError') return 'No se pudo leer el sonido de ese archivo. Prueba con MP3, WAV, M4A, OGG, WEBM o MP4.';
    return cleanError(error);
  };

  // ---- Texto ----
  function line(item) {
    const row = make('p', '', 'voice-line'); row.dataset.source = item.source; row.append(make('time', clock(item.start)));
    if (NAMES[item.source] && view.current.sources.length > 1) row.append(make('b', NAMES[item.source]));
    if (item.lang && new Set(view.current.segments.map(part => part.lang)).size > 1) { const tag = make('i', item.lang.toUpperCase(), 'voice-tag'); tag.title = view.langs[item.lang] || ''; row.append(tag); }
    row.append(make('span', item.text)); return row;
  }
  const following = box => box.scrollTop + box.clientHeight >= box.scrollHeight - 60;
  function paintText() { const box = $('voice-lines'); box.replaceChildren(...(view.current?.segments || []).map(line)); $('voice-text').scrollTop = view.phase === 'idle' ? 0 : box.scrollHeight; paintPartial(); }
  function paintPartial() {
    const parts = Object.entries(view.partial || {}).filter(([, text]) => text);
    $('voice-partial').replaceChildren(...parts.map(([source, text]) => { const row = make('p', '', 'voice-line'); if (NAMES[source] && view.current?.sources.length > 1) row.append(make('b', NAMES[source])); row.append(make('span', text)); return row; }));
  }
  function render() {
    if (!view) return; const { phase, current } = view, on = live();
    $('voice-headline').textContent = { loading: 'Preparando…', listening: 'Escuchando', paused: 'En pausa', finishing: 'Terminando el texto…', file: 'Transcribiendo el archivo…' }[phase] || (current ? 'Transcripción guardada' : 'Listo para transcribir');
    $('voice-icon').dataset.state = phase === 'idle' ? (current ? 'ok' : 'idle') : phase === 'paused' ? 'reboot' : 'busy';
    $('voice-time').textContent = current && phase !== 'loading' ? clock(current.seconds) : '';
    $('voice-start').hidden = phase !== 'idle'; $('voice-start').disabled = !idle(); $('voice-file-button').hidden = phase !== 'idle'; $('voice-file-button').disabled = !idle();
    $('voice-pause').hidden = !on; $('voice-pause').textContent = phase === 'paused' ? 'Continuar' : 'Pausar'; $('voice-stop').hidden = !on && phase !== 'file'; $('voice-stop').textContent = phase === 'file' ? 'Cancelar' : 'Detener';
    $('voice-options').hidden = phase !== 'idle'; $('voice-result').hidden = !current;
    if (current) {
      if (document.activeElement !== $('voice-title')) $('voice-title').value = current.title;
      const empty = !current.segments.length; $('voice-empty').hidden = !empty || Object.values(view.partial || {}).some(Boolean);
      $('voice-empty').textContent = phase === 'idle' ? 'No se escuchó ninguna palabra.' : 'El texto aparece aquí cuando alguien hable.';
      $('voice-copy').disabled = $('voice-save').disabled = empty; $('voice-summary').hidden = phase !== 'idle'; $('voice-summary').disabled = empty || working;
      const summary = current.summary, box = $('voice-ai'); box.hidden = !summary;
      if (summary) {
        const list = (title, items) => { if (!items.length) return []; const ul = make('ul'); ul.append(...items.map(text => make('li', text))); return [make('h3', title), ul]; };
        box.replaceChildren(make('h3', 'Resumen'), make('p', summary.resumen), ...list('Acuerdos', summary.acuerdos), ...list('Tareas', summary.tareas), make('p', 'Hecho con IA a partir del texto: revísalo antes de enviarlo.', 'inet-note'));
      }
    }
    $('voice-saved-card').hidden = !view.list.length || phase !== 'idle';
    $('voice-saved').replaceChildren(...view.list.map(item => {
      const row = make('li'), text = make('div'), open = make('button', 'Abrir', 'secondary'), remove = make('button', 'Borrar', 'secondary'); text.append(make('span', item.title), make('small', when(item.started) + ' · ' + clock(item.seconds)));
      open.type = remove.type = 'button'; open.disabled = remove.disabled = working; open.setAttribute('aria-label', 'Abrir ' + item.title); remove.setAttribute('aria-label', 'Borrar ' + item.title);
      open.onclick = () => run(() => api.voiceShow(item.id)); 
      // Borrar pide un segundo clic: no se puede recuperar.
      remove.onclick = () => { if (remove.dataset.sure) void run(() => api.voiceRemove(item.id)); else { remove.dataset.sure = '1'; remove.textContent = '¿Borrar?'; setTimeout(() => { delete remove.dataset.sure; remove.textContent = 'Borrar'; }, 4000); } };
      row.append(text, open, remove); return row;
    }));
  }
  function update(message) {
    if (!view) return; const before = view.phase, box = $('voice-text'), stick = following(box);
    view.phase = message.phase; view.partial = message.partial; view.lag = message.lag;
    if ('current' in message) { view.current = message.current; paintText(); }
    if (message.list) view.list = message.list;
    for (const [index, item] of message.segments || []) { view.current.segments[index] = item; const row = line(item), old = $('voice-lines').children[index]; if (old) old.replaceWith(row); else $('voice-lines').append(row); }
    if (message.segments || message.phase !== before) paintPartial();
    if (message.error) { closeSound(); say(message.error); } else if (live() && view.lag > 15) say('Poniéndose al día: faltan ' + view.lag + ' s de audio. No se pierde nada.'); else if (/^Poniéndose/.test($('voice-message').textContent)) say('');
    if (message.phase !== before || 'current' in message || message.list || message.segments?.length) render(); if (stick) box.scrollTop = box.scrollHeight;
  }

  // ---- Sonido ----
  function closeSound() { const old = sound; sound = null; if (!old) return; clearInterval(old.timer); for (const stream of old.streams) stream.getTracks().forEach(track => track.stop()); void old.context.close().catch(() => {}); }
  async function openSound(sources, device) {
    const context = new AudioContext({ sampleRate: 16000 }), opened = { context, streams: [], timer: null };
    try {
      await context.audioWorklet.addModule('voice-worklet.js'); const inputs = {};
      if (sources.includes('pc')) {
        // Windows entrega el sonido junto con la pantalla: la imagen se descarta de inmediato.
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        opened.streams.push(stream); for (const track of stream.getVideoTracks()) { track.stop(); stream.removeTrack(track); }
        if (!stream.getAudioTracks().length) throw new Error('Windows no entregó el audio del PC. Revisa que haya un parlante o audífono conectado.'); inputs.pc = stream;
      }
      if (sources.includes('mic')) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(device ? { deviceId: { exact: device } } : {}), echoCancellation: sources.includes('pc'), noiseSuppression: true, autoGainControl: true } });
        opened.streams.push(stream); inputs.mic = stream; stream.getAudioTracks()[0].onended = () => { if (sound === opened) say('El micrófono se desconectó. Detén y vuelve a empezar para usar otro.'); };
      }
      return { ...opened, inputs, listen(send) { for (const [source, stream] of Object.entries(inputs)) { const node = new AudioWorkletNode(context, 'luma-voice', { numberOfInputs: 1, numberOfOutputs: 0 }); node.port.onmessage = ({ data }) => send(source, data); context.createMediaStreamSource(stream).connect(node); } } };
    } catch (error) { for (const stream of opened.streams) stream.getTracks().forEach(track => track.stop()); void context.close(); throw error; }
  }
  async function start() {
    if (!idle()) return; const sources = ['mic', 'pc'].filter(id => $('voice-' + id).checked); if (!sources.length) return say('Elige el micrófono, el audio del PC, o los dos.');
    working = true; render(); say(''); savePrefs(); let opened = null;
    try {
      await api.voiceArm(sources); opened = await openSound(sources, $('voice-device').value); void fillDevices();
      await api.voiceStart({ lang: $('voice-lang').value, sources }); sound = opened; heard = 0; loud = 0;
      opened.listen((source, data) => {
        if (sound !== opened || view.phase !== 'listening') return;
        // Sin nada de sonido en 8 s, avisa: suele ser el micrófono silenciado o uno equivocado.
        if (source === 'mic' && heard < 16) { for (const value of data) loud = Math.max(loud, Math.abs(value)); if (++heard === 16 && loud < 0.001) say('No llega sonido del micrófono. Revisa que no esté silenciado o elige otro.'); }
        if (source === sources[0]) { view.current.seconds += data.length / 16000; $('voice-time').textContent = clock(view.current.seconds); }
        api.voiceAudio(source, data.buffer);
      });
    } catch (error) { if (sound === opened) sound = null; if (opened) { opened.streams.forEach(stream => stream.getTracks().forEach(track => track.stop())); void opened.context.close(); } say(explain(error)); }
    working = false; render();
  }
  async function transcribe(file) {
    if (!file || !idle()) return; if (file.size > 1.5e9) return say('El archivo es muy grande (máximo 1,5 GB).');
    working = true; cancelled = false; savePrefs(); render(); say('Leyendo el sonido del archivo…');
    try {
      const context = new OfflineAudioContext(1, 1, 16000), audio = await context.decodeAudioData(await file.arrayBuffer()), total = audio.length, step = 16000 * 10;
      await api.voiceFileStart({ lang: $('voice-lang').value, title: file.name.replace(/\.[^.]+$/, '') });
      for (let at = 0; at < total && !cancelled; at += step) {
        const size = Math.min(step, total - at), mix = new Float32Array(size), part = new Float32Array(size);
        for (let channel = 0; channel < audio.numberOfChannels; channel++) { audio.copyFromChannel(part, channel, at); for (let i = 0; i < size; i++) mix[i] += part[i] / audio.numberOfChannels; }
        if (!(await api.voiceFileAudio(mix.buffer))) break; const done = (at + size) / 16000; view.current.seconds = done; $('voice-time').textContent = clock(done); say('Transcrito: ' + Math.round((at + size) / total * 100) + ' % de ' + clock(total / 16000));
      }
      await api.voiceFileEnd(cancelled); say(cancelled ? 'Cancelado. Quedó guardado lo que alcanzó a transcribir.' : 'Listo. Quedó guardada en este equipo.');
    } catch (error) { say(explain(error)); }
    working = false; $('voice-file').value = ''; render();
  }
  async function run(task, text = '') { if (working) return; working = true; say(text); render(); try { const next = await task(); if (next?.phase) { view = next; paintText(); } say(''); } catch (error) { say(cleanError(error)); } working = false; render(); }

  // ---- Opciones ----
  function savePrefs() { try { localStorage.setItem('luma-voice', JSON.stringify({ v: 2, lang: $('voice-lang').value, mic: $('voice-mic').checked, pc: $('voice-pc').checked, device: $('voice-device').value })); } catch { /* sin guardar */ } }
  function prefs() { try { return JSON.parse(localStorage.getItem('luma-voice')) || {}; } catch { return {}; } }
  async function fillDevices() {
    const wanted = $('voice-device').value || prefs().device || ''; let list = []; try { list = (await navigator.mediaDevices.enumerateDevices()).filter(item => item.kind === 'audioinput' && item.deviceId && !['default', 'communications'].includes(item.deviceId)); } catch { /* sin permiso */ }
    const option = (value, text) => { const item = make('option', text); item.value = value; return item; };
    $('voice-device').replaceChildren(option('', 'Micrófono de Windows'), ...list.map((item, index) => option(item.deviceId, item.label || 'Micrófono ' + (index + 1)))); if (list.some(item => item.deviceId === wanted)) $('voice-device').value = wanted;
  }
  async function open() {
    show('voice'); status('Transcripción de reuniones.'); $('voice-back').focus();
    try { const next = await api.voiceState(); const first = !view; view = next; if (first) { const saved = prefs(); if (saved.v === 2 && saved.lang in next.langs) /* antes no existía «Detectar idioma»: se parte con él */ $('voice-lang').value = saved.lang; if (typeof saved.mic === 'boolean') { $('voice-mic').checked = saved.mic; $('voice-pc').checked = saved.pc; } } paintText(); render(); void fillDevices(); } catch (error) { say(cleanError(error)); }
  }
  $('home-voice').onclick = () => { if (!busy) void open(); };
  $('voice-back').onclick = () => { if (!busy) void initialize(); };
  $('voice-start').onclick = () => void start();
  $('voice-pause').onclick = () => void api.voicePause(view.phase !== 'paused').catch(error => say(cleanError(error)));
  $('voice-stop').onclick = async () => { if (view.phase === 'file') { cancelled = true; return; } closeSound(); say(''); try { view = await api.voiceStop(); paintText(); render(); if (view.current?.segments.length) say('Quedó guardada en este equipo.'); } catch (error) { say(cleanError(error)); } };
  $('voice-file-button').onclick = () => $('voice-file').click(); $('voice-file').onchange = () => void transcribe($('voice-file').files[0]);
  $('voice-title').onchange = () => { const id = view.current?.id; if (id) void api.voiceRename(id, $('voice-title').value).then(next => { view.list = next.list; if (view.current?.id === id) view.current.title = next.current?.id === id ? next.current.title : $('voice-title').value; render(); }, error => say(cleanError(error))); };
  $('voice-copy').onclick = async () => { try { await api.voiceCopy(view.current.id); $('voice-copy').textContent = 'Copiado'; setTimeout(() => { $('voice-copy').textContent = 'Copiar'; }, 1500); } catch (error) { say(cleanError(error)); } };
  $('voice-save').onclick = async () => { try { const file = await api.voiceSave(view.current.id); if (file) say('Guardado en ' + file); } catch (error) { say(cleanError(error)); } };
  $('voice-summary').onclick = () => void run(() => api.voiceSummarize(view.current.id), 'La IA está leyendo la transcripción…');
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (view) void fillDevices(); });
  return { update, open };
})();
