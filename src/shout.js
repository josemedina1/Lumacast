// Globo del avatar: el proceso principal envía el texto y si va arriba o abajo del avatar.
const box = document.getElementById('shout');
const hint = document.getElementById('hint');
window.lumaShout.onHint(({ below }) => {
  document.body.classList.add('hinting'); document.body.classList.toggle('below', below);
  hint.classList.remove('pop'); void hint.offsetWidth; hint.classList.add('pop');
});
window.lumaShout.onText(({ text, below }) => {
  document.body.classList.remove('hinting');
  document.body.classList.toggle('below', !!below);
  if (box.textContent === text) return;
  box.textContent = text;
  box.classList.remove('pop'); void box.offsetWidth; box.classList.add('pop');
});
