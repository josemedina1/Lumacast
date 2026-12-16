// Aplica el modo de color guardado antes de dibujar la ventana (evita un destello del tema oscuro).
(function () {
  const KEY = 'lumacast-theme';
  function read() { try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; } }
  function apply(theme) {
    const value = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = value;
    document.documentElement.style.colorScheme = value;
    return value;
  }
  apply(read());
  // Otra ventana de LumaCast (la barra flotante) cambió el tema: se aplica aquí también.
  addEventListener('storage', event => { if (event.key === KEY) apply(read()); });
  globalThis.LumaTheme = {
    get: read,
    set(theme) { const value = apply(theme); try { localStorage.setItem(KEY, value); } catch {} return value; }
  };
})();
