// Mini ventana de chat con la IA: se abre con la burbuja de Gemini del menú de clic izquierdo.
// Los chats se guardan con los de LumaCast (mismo historial, cifrado en este equipo).
const chat = window.lumaChat;
const $ = id => document.getElementById(id);
const panel = $('panel'), log = $('log'), input = $('input'), form = $('form');
let chatId = null, messages = [], full = true, busy = false, historyOpen = false;

function el(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; }
// Texto de la IA con formato simple: **negritas** y listas con «- » (sin HTML).
function rich(text) {
  const box = el('div', 'msg assistant');
  let list = null;
  for (const line of String(text).split('\n')) {
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (!line.trim()) { list = null; continue; }
    const target = item ? (list ||= box.appendChild(el('ul'))).appendChild(el('li')) : (list = null, box.appendChild(el('p')));
    for (const [index, part] of (item ? item[1] : line).split('**').entries()) target.append(index % 2 ? el('strong', '', part) : document.createTextNode(part));
  }
  return box;
}
function add(node) { log.querySelector('.hello')?.remove(); log.append(node); log.scrollTop = log.scrollHeight; return node; }
// Resultados de tareas y avisos que se envían a la IA: se muestran como nota.
const isResult = text => /^\[(Resultado de la tarea|El servicio de LumaCast)/.test(String(text || ''));
function addMessage(role, content) {
  if (role === 'assistant') return add(rich(content));
  if (role === 'user' && isResult(content)) role = 'note';
  return add(el('div', 'msg ' + role, content));
}
async function grow(value) {
  if (full === value) return;
  full = value;
  $('head').hidden = !full; log.hidden = !full || historyOpen; $('history').hidden = !full || !historyOpen;
  await chat.grow(full);
}
function cards(steps = []) {
  for (const step of steps) {
    const ui = step.ui; if (!ui) continue;
    const card = el('div', 'card');
    if (ui.type === 'repair') {
      card.append(el('span', '', 'Reparación sugerida: ' + ui.titles.join(', ') + (ui.reason ? '. ' + ui.reason : '')));
      const button = el('button', '', 'Reparar ahora'); button.type = 'button';
      button.onclick = async () => { button.disabled = true; try { await chat.repair(ui.ids); button.textContent = 'Reparando… (avance en Arregla todo)'; } catch (error) { button.disabled = false; addMessage('error', error.message); } };
      card.append(button);
    } else if (ui.type === 'module') {
      card.append(el('span', '', ui.text || ui.title));
      const button = el('button', '', 'Abrir ' + ui.title); button.type = 'button';
      button.onclick = () => { void chat.open(ui.page); };
      card.append(button);
    } else if (ui.type === 'task') {
      // Tarea propuesta por la IA: se ve el comando y solo corre con «Ejecutar»; el resultado vuelve a la IA.
      card.classList.add('task');
      card.append(el('span', '', (ui.admin ? 'Tarea como administrador: ' : 'Tarea: ') + ui.description), el('pre', 'code', ui.command));
      const row = el('div', 'row'), run = el('button', '', ui.label || 'Ejecutar'), cancel = el('button', 'ghost', 'Cancelar');
      run.type = cancel.type = 'button';
      run.onclick = async () => {
        run.disabled = cancel.disabled = true; run.textContent = ui.admin ? 'Acepta el permiso de Windows…' : 'Ejecutando tareas…';
        try {
          const result = await chat.task(ui.id);
          run.textContent = result.ok ? 'Listo' : 'Terminó con error';
          void send('[Resultado de la tarea «' + ui.description + '»] ' + (result.ok ? 'Terminó bien.' : 'Terminó con error (código ' + result.code + ').') + (result.output ? '\nSalida:\n' + result.output : ' Sin salida.'));
        } catch (error) { run.textContent = ui.label || 'Ejecutar'; run.disabled = cancel.disabled = false; addMessage('error', clean(error)); }
      };
      cancel.onclick = () => { run.disabled = cancel.disabled = true; cancel.textContent = 'Cancelada'; };
      row.append(run, cancel); card.append(row);
    } else if (ui.type === 'service') {
      card.append(el('span', '', ui.text));
      const button = el('button', '', ui.label); button.type = 'button';
      button.onclick = async () => {
        button.disabled = true; button.textContent = 'Acepta el permiso de Windows…';
        try { await chat.service(); button.textContent = 'Servicio listo'; void send('[El servicio de LumaCast quedó listo. Reintenta lo que te pedí.]'); }
        catch (error) { button.disabled = false; button.textContent = ui.label; addMessage('error', clean(error)); }
      };
      card.append(button);
    } else continue;
    add(card);
  }
}
function render() {
  log.replaceChildren();
  if (!messages.length) log.append(el('p', 'hello', 'Hola, soy la IA de LumaCast. Pídeme que revise o arregle algo del equipo: por ejemplo «reinicia mi OneDrive» o «mi internet está lento».'));
  for (const message of messages) addMessage(message.role, message.content);
}
// Pedidos de acción («imprime…», «abre…», «crea…») muestran «Ejecutando tareas…»; preguntas, «Pensando…».
const TASK_WORDS = /(^|[^a-záéíóúñ])(imprim|abr(e|ir|a|eme)\b|crea|ejecut|instal|desinstal|reinici|arregl|repar|conect|desconect|borr|elimin|limpi|vac[ií]a|cambi|configur|activ|desactiv|apag|enciend|cierr|mide|medir|actualiz|muev|copi|renombr|descarg|optimiz|liber|predetermin|haz |hazme|pon |sube |baja |agreg|instál|ábr)/i;
const WAIT_TASK = 'Ejecutando tareas…', WAIT_THINK = 'Pensando…';
const waitText = text => !/^\[/.test(String(text || '')) && TASK_WORDS.test(String(text || '')) ? WAIT_TASK : WAIT_THINK;
const clean = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
async function send(text) {
  // Un resultado de tarea que llega mientras la IA responde espera su turno.
  while (busy) await new Promise(resolve => setTimeout(resolve, 300));
  if (!text.trim()) return;
  busy = true; $('send').disabled = true;
  await setHistory(false);
  await grow(true);
  messages.push({ role: 'user', content: text }); addMessage('user', text);
  const feeling = LumaMood.feeling(text); LumaMood.show($('mood'), feeling || (waitText(text) === WAIT_TASK ? 'trabajando' : 'pensando'), feeling ? 3200 : 0);
  const wait = add(el('div', 'msg assistant wait', waitText(text))); waiting = wait;
  try {
    const result = await chat.send({ id: chatId, text });
    wait.remove(); waiting = null;
    chatId = result.id;
    if (!feeling) LumaMood.clear($('mood'));
    if (result.notice) add(el('div', 'msg note', result.notice));
    cards(result.steps);
    if (result.agents?.length) add(el('div', 'agent', 'Agente: ' + result.agents.join(' → ')));
    messages.push({ role: 'assistant', content: result.text }); addMessage('assistant', result.text);
  } catch (error) {
    wait.remove(); waiting = null; LumaMood.show($('mood'), 'error');
    addMessage('error', String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  } finally { busy = false; $('send').disabled = false; input.focus(); }
}
async function setHistory(value) {
  historyOpen = value;
  $('history-toggle').setAttribute('aria-pressed', String(value));
  if (value) {
    await grow(true);
    const list = await chat.list().catch(() => []);
    const box = $('history-list');
    box.replaceChildren(...(list.length ? list.map(item => {
      const row = el('button', 'chat-row' + (item.id === chatId ? ' current' : '')); row.type = 'button';
      row.append(el('b', '', item.title || 'Chat'), el('span', '', new Date(item.updated).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' · ' + item.count + ' mensajes'));
      row.onclick = () => { void openChat(item.id); };
      return row;
    }) : [el('p', 'empty', 'Todavía no hay chats guardados.')]));
  }
  log.hidden = !full || historyOpen; $('history').hidden = !full || !historyOpen;
}
async function openChat(id) {
  const saved = await chat.get(id);
  if (!saved) return;
  chatId = saved.id; messages = saved.messages.map(({ role, content }) => ({ role, content }));
  $('title').textContent = saved.title || 'LumaCast IA';
  await setHistory(false); render();
}
function newChat() { chatId = null; messages = []; $('title').textContent = 'LumaCast IA'; render(); void setHistory(false); input.focus(); }

form.addEventListener('submit', event => { event.preventDefault(); const text = input.value; input.value = ''; void send(text); });
$('history-toggle').onclick = () => { void setHistory(!historyOpen); };
$('new').onclick = newChat;
$('open').onclick = () => { void chat.open('ai' + (chatId ? ':' + chatId : '')); };
$('shrink').onclick = () => { void chat.hide(); };
document.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); void chat.close(); } });
chat.on('wchat-show', () => { panel.classList.remove('show'); void panel.offsetWidth; panel.classList.add('show'); if (!log.childElementCount) render(); setTimeout(() => input.focus(), 30); });
chat.on('wchat-hide', () => { panel.classList.remove('show'); });
chat.on('wchat-place', ({ below }) => { panel.classList.toggle('up', !below); });
let waiting = null;
chat.on('wchat-phase', phase => { if (waiting && phase === 'task') waiting.textContent = WAIT_TASK; });
chat.on('wchat-note', ({ text, role }) => { if (full) add(el('div', 'msg ' + (role === 'error' ? 'error' : 'note'), text)); });
window.addEventListener('storage', event => { if (event.key === 'lumacast-theme') LumaTheme.set(LumaTheme.get()); });
