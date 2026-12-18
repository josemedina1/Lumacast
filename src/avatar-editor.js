// Editor de avatar del inicio: el lápiz sobre el círculo abre un panel para elegir personaje
// y color. Cada personaje recuerda su propio color.
(function () {
  const $ = id => document.getElementById(id);
  const button = $('avatar-edit'), panel = $('avatar-editor'), orb = document.querySelector('#home .lava-orb');
  if (!button || !panel || !window.LumaAvatar) return;
  const characters = [...panel.querySelectorAll('[data-character]')];
  const swatches = [...panel.querySelectorAll('[data-color-choice]')];
  function render() {
    const value = LumaAvatar.get(), color = value.colors[value.character];
    for (const item of characters) {
      const on = item.dataset.character === value.character;
      item.setAttribute('aria-checked', String(on)); item.tabIndex = on ? 0 : -1;
      item.querySelector('.avatar-thumb').dataset.color = value.colors[item.dataset.character];
    }
    for (const item of swatches) {
      const on = item.dataset.colorChoice === color;
      item.setAttribute('aria-checked', String(on)); item.tabIndex = on ? 0 : -1;
    }
    $('avatar-color-name').textContent = LumaAvatar.COLORS[color];
  }
  function pop() { orb.classList.remove('avatar-pop'); void orb.offsetWidth; orb.classList.add('avatar-pop'); }
  function setOpen(open, { focus = true } = {}) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    orb.classList.toggle('editing', open);
    if (open) { render(); if (focus) panel.querySelector('[data-character][aria-checked=true]')?.focus(); }
  }
  function choose(item) {
    if (item.dataset.character) LumaAvatar.set({ character: item.dataset.character });
    else LumaAvatar.set({ color: item.dataset.colorChoice });
    render(); pop();
  }
  button.addEventListener('click', () => setOpen(panel.hidden));
  $('avatar-done').addEventListener('click', () => { setOpen(false); button.focus(); });
  panel.addEventListener('click', event => {
    const item = event.target.closest('[data-character], [data-color-choice]');
    if (item) choose(item);
  });
  // Flechas dentro de cada grupo (personaje / color), como botones de opción.
  panel.addEventListener('keydown', event => {
    const group = characters.includes(event.target) ? characters : swatches.includes(event.target) ? swatches : null;
    if (!group || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    const next = group[(group.indexOf(event.target) + step + group.length) % group.length];
    choose(next); next.focus();
  });
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !panel.contains(event.target) && !button.contains(event.target)) setOpen(false, { focus: false });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); event.stopPropagation(); setOpen(false); button.focus(); }
  }, true);
  window.addEventListener('storage', event => { if (event.key === LumaAvatar.KEY && !panel.hidden) render(); });
  window.LumaAvatarEditor = { open: () => setOpen(true), close: () => setOpen(false, { focus: false }) };
})();
// Mirada del avatar del inicio: los ojos siguen al mouse dentro de la ventana (Nexo y Ónix).
(function () {
  const orb = document.querySelector('#home .lava-orb');
  if (!orb) return;
  let frame = 0, point = null;
  document.addEventListener('pointermove', event => {
    point = { x: event.clientX, y: event.clientY };
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const box = orb.getBoundingClientRect();
      if (!box.width || !point) return;
      const dx = point.x - (box.left + box.width / 2), dy = point.y - (box.top + box.height / 2);
      const distance = Math.hypot(dx, dy), reach = Math.min(1, distance / 260);
      orb.style.setProperty('--look-x', (distance ? dx / distance * reach : 0).toFixed(3));
      orb.style.setProperty('--look-y', (distance ? dy / distance * reach : 0).toFixed(3));
    });
  });
  document.addEventListener('pointerleave', () => { orb.style.setProperty('--look-x', '0'); orb.style.setProperty('--look-y', '0'); });
})();
