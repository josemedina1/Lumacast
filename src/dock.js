// Dock del escritorio: iconos que se agrandan al pasar el mouse (como en macOS), clic para abrir,
// clic derecho para sus opciones, arrastrar para ordenar y «+» para agregar. Fuera del panel la
// ventana deja pasar el mouse al escritorio.
(() => {
  const api = window.lumaDock;
  const $ = id => document.getElementById(id);
  const dock = $('dock'), list = $('items');
  let state = { edge: 'bottom', autoHide: false, items: [] }, inside = false, hideTimer = null, dragId = null;
  const vertical = () => state.edge === 'left' || state.edge === 'right';

  function render() {
    document.body.className = 'edge-' + state.edge + (state.autoHide ? ' autohide' + (inside ? '' : ' tucked') : '');
    list.replaceChildren();
    if (!state.items.length) { const empty = document.createElement('span'); empty.className = 'empty'; empty.textContent = 'Agrega tus apps con +'; list.append(empty); }
    for (const item of state.items) {
      const cell = document.createElement('button');
      cell.type = 'button'; cell.className = 'cell' + (item.missing ? ' missing' : ''); cell.dataset.id = item.id; cell.draggable = true;
      cell.title = item.missing ? item.name + ' (no se encuentra)' : item.name; cell.setAttribute('role', 'listitem'); cell.setAttribute('aria-label', item.name);
      const tile = document.createElement('span'); tile.className = 'tile';
      if (item.icon) { const img = document.createElement('img'); img.src = item.icon; img.alt = ''; tile.append(img); }
      else { const letter = document.createElement('span'); letter.className = 'fallback'; letter.textContent = (item.name || '?').trim().charAt(0).toUpperCase(); tile.append(letter); }
      cell.append(tile);
      cell.onclick = async () => { cell.classList.remove('launch'); void cell.offsetWidth; cell.classList.add('launch'); setTimeout(() => cell.classList.remove('launch'), 1500); await api.open(item.id); };
      cell.oncontextmenu = event => { event.preventDefault(); void api.menu(item.id); };
      cell.ondragstart = event => { dragId = item.id; cell.classList.add('dragging'); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.id); };
      cell.ondragend = () => { dragId = null; cell.classList.remove('dragging'); clearMarks(); };
      list.append(cell);
    }
    magnify(null);
  }
  // Agrandar: el ícono bajo el mouse 1,4 veces y los vecinos un poco menos.
  function magnify(event) {
    const cells = [...dock.querySelectorAll('.cell')];
    for (const cell of cells) {
      let scale = 1;
      if (event) {
        const rect = cell.getBoundingClientRect(), center = vertical() ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
        const distance = Math.abs((vertical() ? event.clientY : event.clientX) - center) / rect.width;
        scale = 1 + 0.4 * Math.max(0, 1 - distance / 2.2) ** 2;
      }
      cell.querySelector('.tile').style.transform = 'scale(' + scale.toFixed(3) + ')';
    }
  }
  function setInside(value) {
    if (inside === value) return;
    inside = value; void api.mouse(value);
    clearTimeout(hideTimer);
    if (state.autoHide) { if (value) document.body.classList.remove('tucked'); else hideTimer = setTimeout(() => { if (!inside) document.body.classList.add('tucked'); }, 700); }
  }
  // La ventana recibe el movimiento aunque deje pasar los clics: así se sabe cuándo el mouse entra
  // al panel o, con «ocultar automáticamente», cuándo toca el borde de la pantalla.
  addEventListener('mousemove', event => {
    const rect = dock.getBoundingClientRect();
    const over = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    const edge = { bottom: event.clientY >= innerHeight - 4, top: event.clientY <= 3, left: event.clientX <= 3, right: event.clientX >= innerWidth - 4 }[state.edge];
    if (over || (state.autoHide && document.body.classList.contains('tucked') && edge)) setInside(true);
    else if (!dragId) setInside(false);
    magnify(over ? event : null);
  });
  document.addEventListener('mouseleave', () => { if (!dragId) { setInside(false); magnify(null); } });
  // ---- Ordenar arrastrando y soltar archivos desde el Explorador ----
  const clearMarks = () => { for (const cell of dock.querySelectorAll('.drop-before')) cell.classList.remove('drop-before'); };
  function dropIndex(event) {
    const cells = [...list.querySelectorAll('.cell')];
    for (let index = 0; index < cells.length; index++) {
      const rect = cells[index].getBoundingClientRect();
      if ((vertical() ? event.clientY < rect.top + rect.height / 2 : event.clientX < rect.left + rect.width / 2)) return index;
    }
    return cells.length;
  }
  dock.addEventListener('dragover', event => {
    event.preventDefault(); setInside(true);
    clearMarks();
    const index = dropIndex(event), cell = list.querySelectorAll('.cell')[index];
    if (cell) cell.classList.add('drop-before');
  });
  dock.addEventListener('drop', event => {
    event.preventDefault(); clearMarks();
    if (dragId) {
      const from = state.items.findIndex(item => item.id === dragId); let index = dropIndex(event);
      if (from >= 0 && index > from) index--;
      if (from >= 0 && index !== from) void api.move(dragId, index);
    } else if (event.dataTransfer.files.length) void api.drop(event.dataTransfer.files);
  });
  $('add').onclick = () => void api.addMenu();
  api.onState(next => { state = next; render(); });
  void api.get().then(next => { state = next; render(); });
})();
