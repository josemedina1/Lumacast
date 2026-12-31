// Ventana de captura: la pantalla congelada con la zona elegida iluminada y el resto oscurecido.
// Modos: rectángulo, círculo, libre (se dibuja el contorno) y pantalla completa. Los recuadros de
// color destacan partes de la captura. Copiar deja un PNG en el portapapeles; Guardar usa el
// formato elegido (PNG y WEBP guardan la transparencia fuera de un círculo o contorno libre).
(() => {
  const api = window.lumaCapture;
  const $ = id => document.getElementById(id);
  const canvas = $('stage'), ctx = canvas.getContext('2d');
  const image = new Image();
  const HANDLE = 8; let MIN = 4, recording = false;
  const state = { mode: 'rect', sel: null, marks: [], marking: false, color: '#ff3b30', drag: null, busy: false };
  if (new URLSearchParams(location.search).has('grabar')) { recording = true; MIN = 48; document.documentElement.classList.add('recording'); }
  let width = innerWidth, height = innerHeight, scale = 1;

  // ---- Formas ----
  const norm = (x1, y1, x2, y2) => ({ x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
  function box(sel = state.sel) {
    if (!sel) return null;
    if (sel.kind === 'full') return { x: 0, y: 0, w: width, h: height };
    if (sel.kind === 'free') {
      const xs = sel.points.map(point => point[0]), ys = sel.points.map(point => point[1]);
      const x = Math.min(...xs), y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
    return { x: sel.x, y: sel.y, w: sel.w, h: sel.h };
  }
  function shape(g, sel) {
    if (sel.kind === 'circle') g.ellipse(sel.x + sel.w / 2, sel.y + sel.h / 2, sel.w / 2, sel.h / 2, 0, 0, Math.PI * 2);
    else if (sel.kind === 'free') { sel.points.forEach(([x, y], index) => index ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); }
    else { const b = box(sel); g.rect(b.x, b.y, b.w, b.h); }
  }
  function inside(x, y) {
    const sel = state.sel; if (!sel) return false;
    if (sel.kind === 'full') return true;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.beginPath(); shape(ctx, sel); const hit = ctx.isPointInPath(x, y); ctx.restore();
    return hit;
  }
  // Agarraderas para cambiar el tamaño (rectángulo y círculo).
  function handles(b) {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2, r = b.x + b.w, d = b.y + b.h;
    return { nw: [b.x, b.y], n: [cx, b.y], ne: [r, b.y], e: [r, cy], se: [r, d], s: [cx, d], sw: [b.x, d], w: [b.x, cy] };
  }
  function handleAt(x, y) {
    const sel = state.sel; if (!sel || !['rect', 'circle'].includes(sel.kind)) return null;
    for (const [name, [hx, hy]] of Object.entries(handles(box()))) if (Math.abs(x - hx) <= HANDLE && Math.abs(y - hy) <= HANDLE) return name;
    return null;
  }
  const CURSORS = { nw: 'nwse', se: 'nwse', ne: 'nesw', sw: 'nesw', n: 'ns', s: 'ns', e: 'ew', w: 'ew' };
  // El círculo siempre es redondo: alto y ancho iguales, anclado en la esquina contraria.
  function square(sel, anchor) {
    const size = Math.max(sel.w, sel.h);
    return { ...sel, x: anchor.left ? sel.x : sel.x + sel.w - size, y: anchor.top ? sel.y : sel.y + sel.h - size, w: size, h: size };
  }

  // ---- Dibujo ----
  function draw() {
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    // Al grabar se ve la pantalla en vivo; un fondo casi invisible basta para que el mouse no la atraviese.
    if (recording) { ctx.fillStyle = 'rgba(0,0,0,.012)'; ctx.fillRect(0, 0, width, height); } else ctx.drawImage(image, 0, 0, width, height);
    const sel = state.sel, drag = state.drag;
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    ctx.beginPath(); ctx.rect(0, 0, width, height);
    if (sel && sel.kind !== 'full' && !(drag?.type === 'lasso')) shape(ctx, sel);
    ctx.fill('evenodd');
    if (drag?.type === 'lasso') {
      ctx.beginPath(); drag.points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
    }
    if (sel) {
      ctx.save(); ctx.beginPath(); shape(ctx, sel); ctx.clip();
      for (const mark of [...state.marks, ...(drag?.type === 'mark' ? [drag.mark] : [])]) drawMark(ctx, mark);
      ctx.restore();
      ctx.beginPath(); shape(ctx, sel); ctx.lineWidth = 1.5; ctx.strokeStyle = '#7cc4ff'; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
      if (sel.kind !== 'rect' && sel.kind !== 'full') { const b = box(); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1; ctx.strokeRect(b.x, b.y, b.w, b.h); }
      if (['rect', 'circle'].includes(sel.kind)) for (const [hx, hy] of Object.values(handles(box()))) { ctx.fillStyle = '#fff'; ctx.strokeStyle = '#2b6cb0'; ctx.lineWidth = 1.5; ctx.fillRect(hx - 4, hy - 4, 8, 8); ctx.strokeRect(hx - 4, hy - 4, 8, 8); }
    }
    layout();
  }
  function drawMark(g, mark) {
    const b = norm(mark.x1, mark.y1, mark.x2, mark.y2);
    g.strokeStyle = mark.color; g.lineWidth = 3; g.lineJoin = 'round'; g.strokeRect(b.x, b.y, b.w, b.h);
  }
  // Barra de acciones junto a la zona (debajo, encima o adentro si no cabe) y el tamaño en píxeles.
  function layout() {
    const sel = state.sel, dragging = !!state.drag && state.drag.type !== 'mark', tools = $('tools'), size = $('size');
    $('modes').hidden = dragging;
    tools.hidden = !sel || dragging;
    // Micrófono y cámara: junto a «Grabar esta zona» o, antes de elegirla, en la barra de arriba.
    if (recording) { const home = sel ? tools : $('modes'), controls = $('rec-controls'); if (controls.parentNode !== home) { if (sel) tools.prepend(controls); else home.append(controls); } $('record').querySelector('span').textContent = sel?.kind === 'full' ? 'Grabar toda la pantalla' : 'Grabar esta zona'; }
    const b = box();
    size.hidden = !b;
    if (!b) return;
    size.textContent = Math.round(b.w * scale) + ' × ' + Math.round(b.h * scale);
    size.style.left = Math.max(4, Math.min(b.x, width - size.offsetWidth - 4)) + 'px';
    size.style.top = (b.y - size.offsetHeight - 6 >= 4 ? b.y - size.offsetHeight - 6 : b.y + 6) + 'px';
    if (tools.hidden) return;
    const tw = tools.offsetWidth, th = tools.offsetHeight;
    let top = b.y + b.h + 8;
    if (top + th > height - 8) top = b.y - th - 8;
    if (top < 8) top = Math.min(height - th - 8, b.y + b.h - th - 8);
    tools.style.left = Math.max(8, Math.min(b.x + b.w - tw, width - tw - 8)) + 'px';
    tools.style.top = Math.max(8, top) + 'px';
  }

  // ---- Mouse ----
  const point = event => [Math.max(0, Math.min(width, event.clientX)), Math.max(0, Math.min(height, event.clientY))];
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || state.busy) return;
    const [x, y] = point(event); canvas.setPointerCapture(event.pointerId);
    const sel = state.sel, handle = handleAt(x, y);
    if (sel && state.marking && inside(x, y)) state.drag = { type: 'mark', mark: { x1: x, y1: y, x2: x, y2: y, color: state.color } };
    else if (handle) state.drag = { type: 'resize', handle, start: box() };
    else if (sel && sel.kind !== 'full' && inside(x, y)) state.drag = { type: 'move', from: [x, y], start: structuredClone(sel) };
    else if (state.mode === 'free') { state.sel = null; state.marks = []; state.drag = { type: 'lasso', points: [[x, y]] }; }
    else if (state.mode !== 'full' || !sel) { state.sel = null; state.marks = []; state.drag = { type: 'new', from: [x, y] }; }
    draw();
  });
  canvas.addEventListener('pointermove', event => {
    const [x, y] = point(event), drag = state.drag;
    if (!drag) { const handle = handleAt(x, y); canvas.className = handle ? CURSORS[handle] : (state.sel && state.sel.kind !== 'full' && !state.marking && inside(x, y) ? 'move' : ''); return; }
    if (drag.type === 'new') {
      const [fx, fy] = drag.from;
      let sel = { kind: state.mode === 'circle' ? 'circle' : 'rect', ...norm(fx, fy, x, y) };
      if (sel.kind === 'circle') { const size = Math.max(sel.w, sel.h); sel = { ...sel, w: size, h: size, x: x < fx ? fx - size : fx, y: y < fy ? fy - size : fy }; }
      state.sel = sel;
    } else if (drag.type === 'lasso') {
      const last = drag.points.at(-1);
      if (Math.hypot(x - last[0], y - last[1]) >= 2) drag.points.push([x, y]);
    } else if (drag.type === 'move') {
      const b = box(drag.start), dx = Math.max(-b.x, Math.min(width - b.x - b.w, x - drag.from[0])), dy = Math.max(-b.y, Math.min(height - b.y - b.h, y - drag.from[1]));
      state.sel = drag.start.kind === 'free' ? { kind: 'free', points: drag.start.points.map(([px, py]) => [px + dx, py + dy]) } : { ...drag.start, x: drag.start.x + dx, y: drag.start.y + dy };
    } else if (drag.type === 'resize') {
      const s = drag.start, h = drag.handle;
      let left = s.x, top = s.y, right = s.x + s.w, bottom = s.y + s.h;
      if (h.includes('w')) left = x; if (h.includes('e')) right = x; if (h.includes('n')) top = y; if (h.includes('s')) bottom = y;
      let sel = { kind: state.sel.kind, ...norm(left, top, right, bottom) };
      if (sel.kind === 'circle') sel = square(sel, { left: !h.includes('w'), top: !h.includes('n') });
      state.sel = sel;
    } else if (drag.type === 'mark') { drag.mark.x2 = x; drag.mark.y2 = y; }
    draw();
  });
  const finish = () => {
    const drag = state.drag; if (!drag) return;
    state.drag = null;
    if (drag.type === 'lasso') state.sel = drag.points.length >= 3 ? { kind: 'free', points: drag.points } : null;
    if (drag.type === 'mark') { const b = norm(drag.mark.x1, drag.mark.y1, drag.mark.x2, drag.mark.y2); if (b.w >= MIN && b.h >= MIN) state.marks.push(drag.mark); }
    const b = box();
    if (b && (b.w < MIN || b.h < MIN)) { state.sel = null; state.marks = []; }
    draw();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);

  // ---- Modos y acciones ----
  function setMode(mode) {
    state.mode = mode; state.marks = []; state.drag = null;
    state.sel = mode === 'full' ? { kind: 'full' } : null;
    for (const button of document.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    $('hint').textContent = mode === 'free' ? 'Dibuja el contorno manteniendo el clic · Esc para salir' : mode === 'full' ? 'Pantalla completa · Esc para salir' : mode === 'circle' ? 'Arrastra para elegir el círculo · Esc para salir' : 'Arrastra para elegir la zona · Esc para salir';
    draw();
  }
  function setMarking(on) { state.marking = on; $('mark').setAttribute('aria-pressed', String(on)); }
  function setColor(color) { state.color = color; for (const item of document.querySelectorAll('.color')) item.setAttribute('aria-checked', String(item.dataset.color === color)); setMarking(true); }
  function note(text) { $('note').textContent = text; $('note').hidden = !text; }
  // Imagen final en píxeles reales de la pantalla. Rectángulo y pantalla completa: sin recorte de
  // forma (bordes exactos). Círculo y libre: fuera de la forma queda transparente (o blanco en JPG).
  async function render(format) {
    const sel = state.sel, b = box(); if (!sel || !b) return null;
    const sx = Math.round(b.x * scale), sy = Math.round(b.y * scale), sw = Math.max(1, Math.round(b.w * scale)), sh = Math.max(1, Math.round(b.h * scale));
    const out = document.createElement('canvas'); out.width = sw; out.height = sh;
    const g = out.getContext('2d');
    if (format === 'jpg') { g.fillStyle = '#fff'; g.fillRect(0, 0, sw, sh); }
    g.setTransform(1, 0, 0, 1, -sx, -sy);
    if (sel.kind === 'circle' || sel.kind === 'free') { g.scale(scale, scale); g.beginPath(); shape(g, sel); g.setTransform(1, 0, 0, 1, -sx, -sy); g.clip(); }
    g.drawImage(image, 0, 0);
    g.scale(scale, scale);
    for (const mark of state.marks) drawMark(g, mark);
    const type = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[format];
    const blob = await new Promise(resolve => out.toBlob(resolve, type, 0.95));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  }
  // Grabar pantalla usa esta misma ventana solo para elegir la zona.
  async function record() { const b = box(); if (state.busy || !b) return; state.busy = true; try { await api.record({ x: b.x / width, y: b.y / height, w: b.w / width, h: b.h / height }); } catch (error) { state.busy = false; note(String(error?.message || error)); } }
  $('record').onclick = () => void record();
  async function act(kind) {
    if (recording) return;
    if (state.busy || !state.sel) return;
    state.busy = true; note('');
    try {
      const format = kind === 'copy' ? 'png' : $('format').value;
      const bytes = await render(format);
      if (!bytes) throw new Error('No se pudo crear la imagen.');
      if (kind === 'copy') await api.copy(bytes); else await api.save(format, bytes);
    } catch (error) { note(String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    finally { state.busy = false; }
  }
  for (const button of document.querySelectorAll('[data-mode]')) button.onclick = () => setMode(button.dataset.mode);
  for (const button of document.querySelectorAll('.color')) button.onclick = () => setColor(button.dataset.color);
  $('mark').onclick = () => setMarking(!state.marking);
  $('undo').onclick = () => { state.marks.pop(); draw(); };
  $('copy').onclick = () => void act('copy');
  $('save').onclick = () => void act('save');
  $('close').onclick = () => void api.close();
  $('format').onchange = () => note($('format').value === 'jpg' && ['circle', 'free'].includes(state.sel?.kind) ? 'JPG no guarda transparencia: fuera de la forma quedará blanco.' : '');
  addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if (key === 'escape') { event.preventDefault(); void api.close(); }
    else if (recording) { if (key === 'enter' && event.target.id !== 'close') { event.preventDefault(); void record(); } else if (key === 'r') setMode('rect'); else if (key === 'p') setMode('full'); }
    else if (event.ctrlKey && key === 'c') { event.preventDefault(); void act('copy'); }
    else if (event.ctrlKey && key === 's') { event.preventDefault(); void act('save'); }
    else if (event.ctrlKey && key === 'z') { event.preventDefault(); $('undo').click(); }
    else if (event.ctrlKey || event.altKey || event.target.tagName === 'SELECT') return;
    else if (key === 'r') setMode('rect'); else if (key === 'c') setMode('circle'); else if (key === 'l') setMode('free'); else if (key === 'p') setMode('full');
    else if (key === 'd' && state.sel) setMarking(!state.marking);
  });
  addEventListener('resize', () => { fit(); draw(); });
  function fit() {
    width = innerWidth; height = innerHeight;
    canvas.width = Math.round(width * devicePixelRatio); canvas.height = Math.round(height * devicePixelRatio);
    scale = recording ? devicePixelRatio : image.naturalWidth ? image.naturalWidth / width : 1;
  }
  // Pruebas: estado visible sin depender de píxeles.
  window.lumaCaptureState = () => ({ mode: state.mode, sel: state.sel && { kind: state.sel.kind, ...box() }, marks: state.marks.length, marking: state.marking, scale });

  void api.get().then(shot => {
    if (!shot) return void api.close();
    if (recording) {
      $('record').hidden = $('rec-controls').hidden = false; fit(); setMode(shot.full ? 'full' : 'rect');
      LumaRecControls({ host: $('rec-controls'), api, place: (menu, box) => { const b = box.getBoundingClientRect(), h = menu.offsetHeight, w = menu.offsetWidth; menu.style.left = Math.max(8, Math.min(b.left, width - w - 8)) + 'px'; menu.style.top = (b.bottom + h + 16 < height ? b.bottom + 10 : Math.max(8, b.top - h - 10)) + 'px'; } });
      api.onOptions(options => note(options.problem || '')); requestAnimationFrame(() => void api.ready()); return;
    }
    if (['png', 'jpg', 'webp'].includes(shot.format)) $('format').value = shot.format;
    image.onload = () => { fit(); setMode('rect'); setColor('#ff3b30'); setMarking(false); };
    image.src = shot.image;
  });
})();
