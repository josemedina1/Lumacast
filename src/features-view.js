// Funciones visibles (pantalla): oculta lo que TI dejó fuera y muestra el panel para elegirlo.
(() => {
  const $ = id => document.getElementById(id);
  const TARGETS = {
    cast: ['choose-send', 'menu-connection'], remote: ['home-remote'], voice: ['home-voice'], internet: ['home-internet'], capture: ['home-capture'], record: ['home-record'], osupdates: ['home-osupdates'],
    fixall: ['home-fixall'], diag: ['home-diag'], drivers: ['home-drivers'], tpm: ['home-tpm'], sap: ['home-sap'], vpn: ['home-vpn', 'menu-vpn'],
    lab: ['home-lab', 'nav-lab-toggle', 'nav-lab'], ai: ['ai-box'], weather: ['menu-weather'], dock: ['menu-dock', 'nav-dock'], look: ['theme-toggle', 'avatar-edit'], update: ['menu-update'], avatar: ['title-avatar'], widget: ['menu-bubbles', 'nav-bubbles']
  };
  const PAGES = { remote: 'remote', picker: 'cast', vpn: 'vpn', lab: 'lab', internet: 'internet', osupdates: 'osupdates', fixall: 'fixall', tpm: 'tpm', sap: 'sap', voice: 'voice', record: 'record', drivers: 'drivers', diag: 'diag', ai: 'ai', onedrive: 'lab' };
  const COMMANDS = { transmit: 'cast', internet: 'internet', vpn: 'vpn', 'vpn-connect': 'vpn', 'vpn-login': 'vpn', weather: 'weather', updates: 'update', ...Object.fromEntries(LumaBubbles.CATALOG.filter(item => item.command).map(item => [item.command, item.feature])) };
  let state = null, locked = false, draft = new Set(), removePin = false, usual = null;
  const allows = id => !id || !state?.restricted || state.shown.includes(id);
  const isTool = id => !state.features.find(item => item.id === id)?.extra;
  const clean = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  function apply(next) {
    if (next) state = next;
    document.body.classList.remove('features-pending');
    if (!state) return;
    const off = (node, value) => node?.classList.toggle('feature-off', value);
    for (const [id, targets] of Object.entries(TARGETS)) for (const target of targets) {
      off($(target), !allows(id));
      off(document.querySelector(`#nav-drawer [data-go="${target}"]`), !allows(id));
    }
    // Los submódulos viven en Arregla todo; si TI lo oculta, los que sigan permitidos vuelven al inicio y al menú.
    const nested = allows('fixall'), home = document.querySelector('#home .tools');
    for (const id of ['diag', 'osupdates', 'drivers', 'tpm', 'sap']) { const tile = $('home-' + id); if (nested) $('fix-modules').append(tile); else home.insertBefore(tile, $('home-vpn')); }
    off($('nav-fix-toggle'), !nested); document.body.classList.toggle('subs-loose', !nested);
    // Solo transmitir (o con PIN): la tuerca sigue en su sitio, pero abre directo este panel (pide el PIN si hay). Con una sola función tampoco hace falta el menú ☰.
    locked = state.restricted && (state.castOnly || state.hasPin);
    document.body.classList.toggle('cast-only', !!state.castOnly);
    const title = document.querySelector('#home .home-copy h1'), intro = document.querySelector('#home .home-copy .intro');
    usual = usual || { title: [...title.childNodes].map(node => node.cloneNode(true)), intro: [...intro.childNodes].map(node => node.cloneNode(true)) };
    if (state.castOnly) { title.textContent = 'Comparte tu pantalla.'; intro.textContent = 'Tú eliges qué mostrar en la sala.'; }
    else { title.replaceChildren(...usual.title.map(node => node.cloneNode(true))); intro.replaceChildren(...usual.intro.map(node => node.cloneNode(true))); }
    for (const node of document.querySelectorAll('#home .avatar-wrap, .vl-avatar-path')) off(node, !allows('avatar'));
    const caption = document.querySelector('.receiver-caption');
    caption.dataset.usual = caption.dataset.usual || caption.textContent;
    caption.textContent = allows('widget') ? caption.dataset.usual : 'La X deja el receptor funcionando en el icono junto al reloj. Para cerrarlo, usa «Cerrar LumaCast» ahí mismo.';
    const tools = state.shown.filter(isTool);
    off($('nav-toggle'), tools.length === 1); document.body.classList.toggle('no-rail', tools.length === 1); window.dispatchEvent(new Event('features-applied'));
    off(document.querySelector('.app-search'), tools.length < state.features.filter(item => !item.extra).length);
    off(document.querySelector('.nav-settings'), !['look', 'weather', 'dock', 'update'].some(allows));
    off(document.querySelector('.nav-pref-row'), !allows('look') && !allows('weather'));
  }
  // ---- Panel ----
  const dialog = $('features-dialog'), message = text => { $('features-message').textContent = text; };
  const sameAs = list => draft.size === list.length && list.every(id => draft.has(id));
  function renderDraft() {
    for (const input of $('features-list').querySelectorAll('input')) input.checked = draft.has(input.value);
    $('features-all').setAttribute('aria-pressed', String(sameAs(state.features.map(item => item.id))));
    $('features-cast').setAttribute('aria-pressed', String(sameAs(['cast', ...[...draft].filter(id => !isTool(id))])));
    $('features-count').textContent = draft.size + ' de ' + state.features.length;
    $('features-pin-remove').hidden = !state.hasPin || removePin;
    $('features-pin').placeholder = removePin ? 'Se quitará al guardar' : state.hasPin ? 'PIN actual (escribe otro para cambiarlo)' : 'Sin PIN';
  }
  function render() {
    const ask = state.needsPin;
    $('features-unlock').hidden = !ask; $('features-body').hidden = ask; message('');
    $('features-unlock-pin').value = ''; $('features-pin').value = ''; removePin = false;
    if (ask) { $('features-unlock-pin').focus(); return; }
    draft = new Set(state.shown);
    $('features-list').replaceChildren(...state.features.map(item => {
      const label = document.createElement('label'), input = document.createElement('input'), name = document.createElement('span');
      input.type = 'checkbox'; input.value = item.id; name.textContent = item.name; label.append(input, name);
      input.onchange = () => { if (input.checked) draft.add(item.id); else draft.delete(item.id); message(''); renderDraft(); };
      return label;
    }));
    renderDraft();
  }
  async function open() {
    if (dialog.open) return;
    for (const other of document.querySelectorAll('dialog[open]')) other.close();
    apply(await window.tsg.featuresState());
    dialog.showModal(); render();
  }
  $('features-unlock').onsubmit = async event => {
    event.preventDefault();
    try { state = await window.tsg.featuresUnlock($('features-unlock-pin').value); render(); $('features-cast').focus(); }
    catch (error) { $('features-unlock-pin').value = ''; $('features-unlock-pin').focus(); message(clean(error)); }
  };
  $('features-all').onclick = () => { draft = new Set(state.features.map(item => item.id)); message(''); renderDraft(); };
  $('features-cast').onclick = () => { draft = new Set(['cast', ...[...draft].filter(id => !isTool(id))]); message(''); renderDraft(); };
  $('features-pin').oninput = () => { $('features-pin').value = $('features-pin').value.replace(/\D/g, ''); removePin = false; renderDraft(); };
  $('features-pin-remove').onclick = () => { removePin = true; $('features-pin').value = ''; renderDraft(); };
  $('features-form').onsubmit = async event => {
    event.preventDefault();
    try {
      const pin = $('features-pin').value;
      apply(await window.tsg.featuresSave({ shown: [...draft], ...(pin ? { pin } : removePin ? { pin: null } : {}) }));
      dialog.close(); window.dispatchEvent(new Event('features-saved'));
    } catch (error) { message(clean(error)); }
  };
  // Rol, IP del receptor y calidad: desde aquí, porque en «Solo transmitir» no está el menú de configuración.
  let keepUnlocked = false;
  $('features-connection').onclick = () => { keepUnlocked = true; dialog.close(); window.dispatchEvent(new Event('features-connection')); };
  $('features-close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { if (!keepUnlocked) void window.tsg.featuresLock().catch(() => {}); keepUnlocked = false; });
  document.addEventListener('keydown', event => { if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === 'KeyF') { event.preventDefault(); void open(); } });
  // Solo transmitir: en Inicio la ventana mide lo que ocupa el botón. Con otra pantalla o un panel abierto, crece.
  const main = document.querySelector('main'); let fitted = 0;
  function fitWindow() {
    if (!state) return;
    const small = !!state.castOnly && document.body.classList.contains('on-home') && !document.querySelector('dialog[open]');
    document.body.classList.toggle('compact-window', small);
    const height = small ? Math.ceil(main.getBoundingClientRect().bottom - document.body.getBoundingClientRect().top) : 0;
    if (height === fitted) return;
    fitted = height; void window.tsg.windowCompact(height).catch(() => {});
  }
  const watch = new MutationObserver(fitWindow);
  watch.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  for (const node of document.querySelectorAll('dialog')) watch.observe(node, { attributes: true, attributeFilter: ['open'] });
  new ResizeObserver(fitWindow).observe(main);
  window.LumaFeatures = { apply, open, get locked() { return locked; }, allows, allowsPage: page => allows(PAGES[page]), allowsCommand: command => allows(COMMANDS[command]) };
})();
