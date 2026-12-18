// Animaciones decorativas sin saturar el equipo (pensado para PCs de gama media-baja).
// Las animaciones que se repiten sin fin (la lava y el vuelo del avatar, brillos, giros) se pausan
// y avanzan a pocos cuadros por segundo en vez de 60: el avatar usa filtros SVG (desenfoque) que
// se vuelven a dibujar en cada cuadro, y a 60 cuadros eso ocupaba más de 2 núcleos del procesador.
// Las transiciones y animaciones cortas (abrir menús, botones) siguen siendo fluidas.
// Con la ventana oculta o minimizada no avanza nada. Y si no se está usando LumaCast (la ventana
// sin foco y sin el mouse encima durante unos segundos, por ejemplo mientras se trabaja en Excel),
// se quedan quietas hasta que vuelva el mouse o el foco: así LumaCast casi no gasta nada en el día.
(function () {
  // En equipos de gama baja (≤ 4 núcleos o ≤ 4 GB de memoria) avanzan aún más lento.
  const lowEnd = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
  const FPS = lowEnd ? 8 : 15, STEP = 1000 / FPS;
  const managed = new Set();
  const IDLE_AFTER = 12000;
  let timer = 0, last = 0, active = true, awake = true, idleTimer = 0, focused = document.hasFocus();

  const endless = animation => animation.effect?.getComputedTiming?.().iterations === Infinity;
  function adopt(animations) {
    for (const animation of animations) {
      if (managed.has(animation) || !endless(animation)) continue;
      animation.pause(); managed.add(animation);
    }
    if (managed.size) start();
  }
  function tick() {
    const now = performance.now(), elapsed = Math.min(now - last, 250); last = now;
    for (const animation of managed) {
      // Elementos que ya no están (o cuya animación cambió) se sueltan.
      if (animation.playState === 'idle' || !animation.effect?.target?.isConnected) { managed.delete(animation); continue; }
      animation.currentTime = (animation.currentTime || 0) + elapsed;
    }
    if (!managed.size) stop();
  }
  function start() { if (timer || !active || !awake) return; last = performance.now(); timer = setInterval(tick, STEP); }
  function stop() { clearInterval(timer); timer = 0; }
  function setActive(value) {
    active = !!value;
    if (active) { adopt(document.getAnimations()); start(); } else stop();
  }
  function scan() { adopt(document.getAnimations()); }
  // En uso: foco en la ventana o el mouse encima. Sin uso por IDLE_AFTER, se pausan.
  function wake() {
    clearTimeout(idleTimer);
    if (!awake) { awake = true; start(); }
    idleTimer = setTimeout(() => { if (!focused) { awake = false; stop(); } }, IDLE_AFTER);
  }
  // La ventana principal avisa además desde Electron (el foco de Windows no siempre llega a la página).
  function setFocused(value) { focused = !!value; wake(); }
  let lastMove = 0;
  for (const name of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(name, wake, true);
  window.addEventListener('focus', () => setFocused(true));
  window.addEventListener('pointermove', () => { const now = performance.now(); if (now - lastMove > 500) { lastMove = now; wake(); } }, true);
  window.addEventListener('blur', () => setFocused(false));
  wake();

  // Animaciones nuevas (al cambiar de página, abrir el loader de VPN, etc.).
  document.addEventListener('animationstart', event => adopt(event.target.getAnimations()), true);
  document.addEventListener('visibilitychange', () => setActive(document.visibilityState === 'visible'));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan); else scan();
  if (lowEnd) document.documentElement.classList.add('low-end');
  window.LumaMotion = { setActive, setFocused, scan, wake, get count() { return managed.size; }, get running() { return !!timer; }, FPS, lowEnd };
})();
