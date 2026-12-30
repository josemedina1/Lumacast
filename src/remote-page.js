// Página «Conexión remota» de LumaCast: muestra su marco y lleva sus mensajes al proceso principal.
(function () {
  const frame = $('remote-frame'), line = $('home-remote').querySelector('p'), usual = line.textContent; let live = false;
  const post = message => frame.contentWindow?.postMessage(message, '*');
  window.addEventListener('message', ({ source, data }) => {
    if (!frame.contentWindow || source !== frame.contentWindow || !data) return;
    if (data.kind === 'ask') api.remoteAsk(data.command, data.value).then(value => { if (data.command === 'fullscreen') full(value); post({ kind: 'reply', id: data.id, value }); }, error => post({ kind: 'reply', id: data.id, error: cleanError(error) }));
    else if (data.kind === 'tell') api.remoteTell(data.command, data.value);
    else if (data.kind === 'live') { live = !!data.on; document.body.classList.toggle('remote-live', live); line.textContent = live ? 'Sesión abierta: toca para volver' : usual; if (!live) { full(false); void api.remoteAsk('windowed').catch(() => {}); } }
  });
  const full = on => document.body.classList.toggle('remote-full', !!on);
  api.onRemote(message => { if (message.t === 'fullscreen') full(message.on); post({ kind: 'event', message }); });
  $('home-remote').onclick = async () => {
    try {
      await api.remoteOpen(); if (!frame.src) frame.src = 'remote-view.html';
      show('remote'); status('Conexión remota.'); (live ? frame : $('remote-back')).focus();
    } catch (error) { line.textContent = cleanError(error); setTimeout(() => { line.textContent = live ? 'Sesión abierta: toca para volver' : usual; }, 6000); }
  };
  $('remote-back').onclick = () => { if (!busy) void initialize(); };
})();
