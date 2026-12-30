// Avatar de LumaCast: personaje (Pingüino, Brote, Ónix, Nexo o Panda rojo) y color de cada uno. Se guarda en
// localStorage y se sincroniza entre la ventana principal y la barra flotante.
(function () {
  const KEY = 'lumacast-avatar';
  // Nexo: inteligencia artificial para empresas (esfera de luz con órbitas, circuitos y visor).
  const CHARACTERS = { penguin: { name: 'Pingüino', color: 'lava' }, robot: { name: 'Brote', color: 'forest' }, onyx: { name: 'Ónix', color: 'ocean' }, nexo: { name: 'Nexo', color: 'sun' }, panda: { name: 'Panda rojo', color: 'copper' } };
  const COLORS = { lava: 'Lava', ocean: 'Océano', forest: 'Bosque', grape: 'Uva', sun: 'Sol', graphite: 'Grafito', copper: 'Cobre' };
  const defaults = () => ({ character: 'penguin', colors: Object.fromEntries(Object.entries(CHARACTERS).map(([key, item]) => [key, item.color])) });
  function get() {
    const value = defaults();
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
      if (CHARACTERS[saved.character]) value.character = saved.character;
      for (const key of Object.keys(CHARACTERS)) if (COLORS[saved.colors?.[key]]) value.colors[key] = saved.colors[key];
    } catch {}
    return value;
  }
  function applyTo(element, value = get()) {
    element.dataset.avatar = value.character;
    element.dataset.color = value.colors[value.character];
  }
  function apply(value = get()) {
    for (const element of document.querySelectorAll('[data-avatar-host]')) applyTo(element, value);
    return value;
  }
  // set({ character }) cambia de personaje; set({ color }) cambia el color del personaje actual.
  function set({ character, color } = {}) {
    const value = get();
    if (CHARACTERS[character]) value.character = character;
    if (COLORS[color]) value.colors[value.character] = color;
    try { localStorage.setItem(KEY, JSON.stringify(value)); } catch {}
    return apply(value);
  }
  window.LumaAvatar = { KEY, CHARACTERS, COLORS, get, set, apply };
  window.addEventListener('storage', event => { if (event.key === KEY) apply(); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => apply()); else apply();
})();
