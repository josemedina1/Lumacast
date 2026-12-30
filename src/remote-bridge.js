// Conexión remota va dentro de la ventana principal, en su propio marco aislado. Este puente le da
// `remote` hablando solo con LumaCast (remote-page.js), que a su vez habla con el proceso principal.
(function () {
  const waiting = new Map(), listeners = []; let next = 1;
  const post = message => parent.postMessage(message, '*'); // file:// no tiene origen propio; el destino es siempre LumaCast
  addEventListener('message', ({ source, data }) => {
    if (source !== parent || !data) return;
    if (data.kind === 'event') for (const listener of listeners) listener(data.message);
    if (data.kind === 'reply') { const item = waiting.get(data.id); waiting.delete(data.id); if (item) data.error == null ? item.resolve(data.value) : item.reject(new Error(data.error)); }
  });
  window.remote = {
    ask: (command, value) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); post({ kind: 'ask', id, command, value }); }),
    tell: (command, value) => post({ kind: 'tell', command, value }),
    on: listener => listeners.push(listener),
    live: on => post({ kind: 'live', on })
  };
})();
