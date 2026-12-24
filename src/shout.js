// Globo del avatar: el proceso principal envía el texto y si va arriba o abajo del avatar.
const box = document.getElementById('shout');
const hint = document.getElementById('hint');
window.lumaShout.onHint(({ below }) => {
  document.body.classList.remove('noticing'); document.body.classList.add('hinting'); document.body.classList.toggle('below', below);
  hint.classList.remove('pop'); void hint.offsetWidth; hint.classList.add('pop');
});
window.lumaShout.onText(({ text, below }) => {
  document.body.classList.remove('hinting', 'noticing');
  document.body.classList.toggle('below', !!below);
  if (box.textContent === text) return;
  box.textContent = text;
  box.classList.remove('pop'); void box.offsetWidth; box.classList.add('pop');
});
// Aviso del avatar (actualizaciones pendientes): se puede pulsar y su punta señala al avatar.
const notice = document.getElementById('notice');
window.lumaShout.onNotice(({ text, below, tail }) => {
  document.body.classList.remove('hinting'); document.body.classList.add('noticing'); document.body.classList.toggle('below', below);
  notice.textContent = text;
  const edge = Math.min(Math.max(tail - notice.offsetLeft, 16), notice.offsetWidth - 16);
  notice.style.setProperty('--tail', edge + 'px');
  notice.classList.remove('pop'); void notice.offsetWidth; notice.classList.add('pop');
});
notice.onclick = () => { void window.lumaShout.click().catch(() => {}); };
