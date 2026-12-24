// Página SAP: carpetas del servidor, causas con su arreglo, errores del cliente e historial de cortes.
window.LumaSap = (() => {
  let view = null, working = false, opened = false;
  const make = (tag, text = '', className = '') => { const element = document.createElement(tag); if (text) element.textContent = text; if (className) element.className = className; return element; };
  const steps = items => { const list = make('ol'); for (const text of items) list.append(make('li', text)); return list; };
  const when = time => new Date(time).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const FIX = {
    credential: ['Guardar la clave', problem => api.sapCredential(problem.host), 'Escribe la clave en el cuadro de Windows…'],
    reconnect: ['Reconectar', () => api.sapReconnect(), 'Reconectando…'],
    'sap-admin': ['Abrir SAP como administrador', () => api.sapAdmin(), 'Abriendo SAP…'],
    vpn: ['Ver la VPN', () => { $('home-vpn').click(); }, '']
  };
  async function run(task, text = '') {
    if (working) return; working = true; $('sap-message').textContent = text; render(); let failure = '';
    try { const state = await task(); if (state?.paths) view = state; } catch (error) { failure = cleanError(error); }
    working = false; render(); if (failure) $('sap-message').textContent = failure;
  }
  function row(state, title, detail, time) {
    const item = make('li'), dot = make('span', '', 'sap-dot'), text = make('div'); dot.dataset.state = state; dot.setAttribute('aria-hidden', 'true');
    text.append(make('span', title)); if (detail) text.append(make('small', detail)); item.append(dot, text); if (time) item.append(make('time', when(time))); return item;
  }
  function render(state) {
    if (state) view = state; if (!view) return;
    const busy = view.busy || working, errors = view.problems.filter(item => item.level === 'error').length, warns = view.problems.filter(item => item.level === 'warn').length, bad = view.folders.some(item => !item.ok);
    $('sap-server').textContent = view.server ? 'Servidor ' + view.server : 'SAP Business One no está instalado en este equipo';
    $('sap-headline').textContent = busy ? 'Revisando…' : !view.paths.length ? 'Agrega una carpeta para empezar' : !view.lastScan ? 'Sin revisar' : errors || bad ? 'Hay un problema con SAP' : warns ? 'Las carpetas funcionan, con avisos' : 'Las carpetas funcionan bien';
    $('sap-icon').dataset.state = busy ? 'busy' : errors || bad ? 'error' : warns ? 'reboot' : view.lastScan ? 'ok' : 'idle';
    if (!busy) $('sap-message').textContent = view.lastScan ? 'Última revisión: ' + when(view.lastScan) : '';
    $('sap-scan').disabled = busy; $('sap-watch').checked = view.watch;
    $('sap-problems').replaceChildren(...view.problems.map(problem => {
      const item = make('li', '', 'tpm-problem'); item.dataset.level = problem.level; item.dataset.problem = problem.id; item.append(make('b', problem.title), make('p', problem.detail));
      if (problem.steps) item.append(steps(problem.steps));
      const fix = FIX[problem.action]; if (fix) { const button = make('button', fix[0], 'secondary sap-fix'); button.type = 'button'; button.disabled = busy; button.onclick = () => run(() => fix[1](problem), fix[2]); item.append(button); }
      return item;
    }));
    $('sap-folders').replaceChildren(...view.paths.map(target => {
      const folder = view.folders.find(item => item.path === target), item = row(!folder ? 'idle' : folder.ok ? 'ok' : 'error', target, folder ? folder.text : 'Sin revisar');
      const remove = make('button', 'Quitar', 'secondary'); remove.type = 'button'; remove.disabled = busy; remove.setAttribute('aria-label', 'Quitar ' + target); remove.onclick = () => run(() => api.sapRemove(target)); item.append(remove); return item;
    }));
    $('sap-errors').replaceChildren(...(view.errors.length ? view.errors.map(error => { const item = row('error', error.title + (error.count > 1 ? ' (' + error.count + ')' : ''), error.cause + ' ' + error.steps.join(' '), error.last); return item; }) : [row('idle', !view.lastScan ? 'Aún no se revisa.' : view.files ? 'Sin errores conocidos en los últimos 45 días.' : 'SAP no tiene registros recientes en este equipo.')]));
    $('sap-history').replaceChildren(...(view.history.length ? view.history.map(item => row(item.type === 'cut' ? 'error' : 'ok', item.type === 'cut' ? 'Se cortó: ' + item.text : item.type === 'fixed' ? item.text : 'Volvió a funcionar', item.path, item.time)) : [row('idle', 'Sin cortes registrados.')]));
  }
  async function open() {
    show('sap'); status('SAP Business One.'); $('sap-back').focus();
    try { view = await api.sapState(); render(); } catch (error) { $('sap-message').textContent = cleanError(error); return; }
    if (!opened && view.paths.length) { opened = true; await run(() => api.sapScan(), 'Probando las carpetas y leyendo los registros…'); }
  }
  $('home-sap').onclick = () => { if (!busy) void open(); };
  $('sap-back').onclick = () => { if (!busy) void initialize(); };
  $('sap-scan').onclick = () => run(() => api.sapScan(), 'Probando las carpetas y leyendo los registros…');
  $('sap-watch').onchange = () => run(() => api.sapWatch($('sap-watch').checked));
  $('sap-add').onsubmit = event => { event.preventDefault(); void run(async () => { await api.sapAdd($('sap-path').value); $('sap-path').value = ''; return api.sapScan(); }, 'Probando la carpeta…'); };
  $('sap-explain').onsubmit = async event => {
    event.preventDefault(); const box = $('sap-answer'), button = event.target.querySelector('button'); box.hidden = false; box.replaceChildren(make('p', 'Buscando la solución…')); button.disabled = true;
    try { const answer = await api.sapExplain({ text: $('sap-text').value }); box.replaceChildren(make('b', answer.title), make('p', answer.cause), steps(answer.steps)); if (answer.ai) box.append(make('p', 'Respuesta de IA: confírmala con TI antes de cambiar algo en el servidor.')); } catch (error) { box.replaceChildren(make('p', cleanError(error))); }
    button.disabled = false;
  };
  return { render, open };
})();
