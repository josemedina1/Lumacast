// Análisis del equipo remoto para el panel de TI. Para gastar lo mínimo de IA:
//   1. las reglas de aquí detectan los problemas comunes sin usar IA (en vivo y gratis);
//   2. un modelo liviano recibe solo un resumen de unas líneas y explica la causa (una consulta);
//   3. otro modelo elige las soluciones de la lista cerrada ACTIONS (una consulta).
// La IA nunca ejecuta nada: el técnico aplica cada solución y el equipo remoto la valida de nuevo.
// El resumen que va a la IA no lleva nombres de personas, correos ni el nombre del equipo.
const gb = mb => (mb / 1024).toFixed(1).replace('.', ',') + ' GB';
const arr = value => (Array.isArray(value) ? value : value == null ? [] : [value]);

const NAMES = { 'chrome.exe': 'Google Chrome', 'msedge.exe': 'Microsoft Edge', 'brave.exe': 'Brave', 'firefox.exe': 'Firefox', 'msedgewebview2.exe': 'Componente web de Edge', 'photoshop.exe': 'Photoshop', 'illustrator.exe': 'Illustrator', 'indesign.exe': 'InDesign', 'afterfx.exe': 'After Effects', 'adobe premiere pro.exe': 'Premiere Pro', 'lightroom.exe': 'Lightroom', 'acad.exe': 'AutoCAD', 'revit.exe': 'Revit', 'blender.exe': 'Blender', 'sketchup.exe': 'SketchUp', 'arcgispro.exe': 'ArcGIS Pro', 'qgis-bin.exe': 'QGIS', 'qgis-ltr-bin.exe': 'QGIS', 'excel.exe': 'Excel', 'winword.exe': 'Word', 'powerpnt.exe': 'PowerPoint', 'outlook.exe': 'Outlook', 'olk.exe': 'Outlook (nuevo)', 'ms-teams.exe': 'Teams', 'teams.exe': 'Teams', 'onedrive.exe': 'OneDrive', 'spotify.exe': 'Spotify', 'discord.exe': 'Discord', 'slack.exe': 'Slack', 'whatsapp.exe': 'WhatsApp', 'whatsapp.root.exe': 'WhatsApp', 'zoom.exe': 'Zoom', 'code.exe': 'Visual Studio Code', 'explorer.exe': 'Explorador de Windows', 'msmpeng.exe': 'Antivirus de Windows', 'dwm.exe': 'Escritorio de Windows', 'svchost.exe': 'Servicios de Windows', 'memory compression': 'Memoria comprimida', 'searchindexer.exe': 'Búsqueda de Windows', 'tiworker.exe': 'Windows Update', 'lumacast.exe': 'LumaCast', 'creative cloud.exe': 'Creative Cloud', 'acrobat.exe': 'Acrobat', 'acrord32.exe': 'Acrobat Reader' };
const label = name => NAMES[String(name).toLowerCase()] || String(name).replace(/\.exe$/i, '');
// Programas de trabajo pesado: cuánta RAM necesitan para andar bien (GB).
const HEAVY = { 'photoshop.exe': 16, 'illustrator.exe': 16, 'indesign.exe': 16, 'afterfx.exe': 32, 'adobe premiere pro.exe': 32, 'lightroom.exe': 16, 'acad.exe': 16, 'revit.exe': 32, 'blender.exe': 16, 'sketchup.exe': 16, 'arcgispro.exe': 16, 'qgis-bin.exe': 16, 'qgis-ltr-bin.exe': 16 };
// Nunca se cierran ni se les cambia la prioridad.
const PROTECTED = /^(system|registry|secure system|memory compression|idle|smss|csrss|wininit|winlogon|services|lsass|lsaiso|svchost|fontdrvhost|dwm|explorer|sihost|taskhostw|backgroundtaskhost|msedgewebview2|ctfmon|conhost|runtimebroker|shellexperiencehost|startmenuexperiencehost|searchhost|textinputhost|applicationframehost|dllhost|wudfhost|audiodg|spoolsv|msmpeng|mpdefendercoreservice|nissrv|securityhealth.*|smartscreen|lumacast.*|powershell|electron|sentinel.*|csfalcon.*|forti.*|avast.*|avg.*|ekrn|egui|avp|bd.*|mbam.*|sophos.*|trustedinstaller|tiworker)(\.exe)?$/i;
const closable = app => !!app?.user && /\.exe$/i.test(app.name) && !PROTECTED.test(app.name);

// ---- Soluciones: lista cerrada. «run» dice quién la ejecuta en el equipo remoto (ver remote.js) ----
const SERVICES = ['Spooler', 'Audiosrv', 'W32Time', 'wuauserv', 'WSearch'];
const REPAIRS = ['cleanup', 'printer', 'audio', 'time'];
const ACTIONS = {
  cerrar: { title: args => `Cerrar ${label(args.programa)}`, hint: 'Se cierra como con la X: si hay cambios sin guardar, el programa pregunta.', ia: 'cerrar{programa}: cierra un programa abierto (pregunta si hay cambios sin guardar)', check: (args, state) => state.apps.some(app => app.name === args.programa && closable(app)) },
  forzar_cierre: { title: args => `Forzar el cierre de ${label(args.programa)}`, hint: 'Pierde los cambios sin guardar. Úsalo solo si está pegado.', danger: true, check: (args, state) => state.apps.some(app => app.name === args.programa && closable(app)) },
  priorizar: { title: args => `Dar prioridad a ${label(args.programa)}`, hint: 'Windows atiende primero a este programa y deja en modo eficiente a los otros hasta que se cierren.', ia: 'priorizar{programa}: da prioridad de procesador a un programa de trabajo y baja la de los de fondo', check: (args, state) => state.apps.some(app => app.name === args.programa && closable(app)) },
  prioridad_normal: { title: () => 'Volver las prioridades a normal', hint: 'Deshace «Dar prioridad».', check: () => true },
  desactivar_inicio: { title: args => `Quitar «${args.nombre}» del inicio`, hint: 'Deja de abrirse con Windows. Se puede volver a activar en el Administrador de tareas.', ia: 'desactivar_inicio{nombre}: evita que un programa se abra con Windows', check: (args, state) => state.startup.some(item => item.name === args.nombre && item.enabled && item.mine) },
  energia: { title: args => (args.plan === 'alto' ? 'Usar el plan de energía «Alto rendimiento»' : 'Usar el plan de energía «Equilibrado»'), hint: 'En notebooks, «Alto rendimiento» gasta más batería.', ia: 'energia{plan:"alto"|"equilibrado"}: cambia el plan de energía', check: args => ['alto', 'equilibrado'].includes(args.plan) },
  reparar: { title: args => ({ cleanup: 'Liberar espacio en el disco', printer: 'Reparar las impresoras', audio: 'Reparar el sonido', time: 'Sincronizar la hora' }[args.id]), hint: 'Reparación de «Arregla todo» de LumaCast.', ia: 'reparar{id:"cleanup"|"printer"|"audio"|"time"}: cleanup libera espacio, printer impresoras, audio sonido, time hora', check: args => REPAIRS.includes(args.id) },
  reiniciar_servicio: { title: args => `Reiniciar el servicio ${args.servicio}`, hint: 'Reinicia un servicio de Windows.', ia: 'reiniciar_servicio{servicio:"' + SERVICES.join('"|"') + '"}', check: args => SERVICES.includes(args.servicio) },
  reiniciar_explorador: { title: () => 'Reiniciar el Explorador de Windows', hint: 'La barra de tareas desaparece unos segundos.', ia: 'reiniciar_explorador{}: barra de tareas o escritorio pegados', check: () => true },
  reiniciar_onedrive: { title: () => 'Reiniciar OneDrive', hint: 'No borra archivos.', ia: 'reiniciar_onedrive{}: OneDrive pegado o consumiendo mucho', check: () => true }
};
const FIELDS = { cerrar: ['programa'], forzar_cierre: ['programa'], priorizar: ['programa'], desactivar_inicio: ['nombre'], energia: ['plan'], reparar: ['id'], reiniciar_servicio: ['servicio'] };
// Devuelve la acción limpia (solo sus campos) o null si no corresponde a este equipo.
function validAction(name, input, state) {
  const action = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : null; if (!action) return null;
  const args = {}; for (const field of FIELDS[name] || []) args[field] = String(input?.[field] ?? '').slice(0, 200);
  const full = { apps: arr(state?.apps), startup: arr(state?.startup) };
  if (args.programa) { const found = full.apps.find(app => app.name.toLowerCase() === args.programa.toLowerCase()); if (found) args.programa = found.name; }
  return action.check(args, full) ? { name, args, title: action.title(args), hint: action.hint, danger: !!action.danger } : null;
}

// Promedio de las últimas mediciones: un pico de un segundo no es un problema.
function average(samples) {
  const list = arr(samples).slice(-6); if (!list.length) return null;
  const last = list[list.length - 1], mean = key => list.reduce((sum, item) => sum + (item[key] || 0), 0) / list.length;
  const sums = new Map();
  for (const sample of list) for (const app of arr(sample.apps)) { const item = sums.get(app.name) || { cpu: 0, gpu: 0, io: 0 }; item.cpu += app.cpu; item.gpu += app.gpu; item.io += app.io; sums.set(app.name, item); }
  return { ...last, cpu: mean('cpu'), gpu: mean('gpu'), disk: mean('disk'), paging: mean('paging'), apps: arr(last.apps).map(app => { const item = sums.get(app.name); return { ...app, cpu: item.cpu / list.length, gpu: item.gpu / list.length, io: item.io / list.length }; }) };
}

// ---- Reglas locales ----
function review(facts, samples) {
  const live = average(samples), findings = [];
  const state = { apps: live?.apps || [], startup: arr(facts?.startup) };
  const add = (level, area, title, text, ...actions) => findings.push({ level, area, title, text, actions: actions.map(([name, args]) => validAction(name, args, state)).filter(Boolean) });
  const top = (key, min, count = 3) => state.apps.filter(app => app[key] >= min).sort((a, b) => b[key] - a[key]).slice(0, count);
  if (live) {
    const total = live.ramTotal, used = total - live.ramFree, percent = Math.round((used / total) * 100), installed = facts?.ramInstalled || total;
    const heavy = state.apps.filter(app => HEAVY[app.name.toLowerCase()] && app.user).sort((a, b) => b.ram - a.ram)[0];
    const others = state.apps.filter(app => closable(app) && app !== heavy && app.ram >= 250 && !/^onedrive\.exe$/i.test(app.name)).sort((a, b) => b.ram - a.ram);
    if (percent >= 80 || live.commit / live.commitLimit >= 0.9) {
      const names = (heavy ? [heavy, ...others] : others).slice(0, 4).map(app => `${label(app.name)} ${gb(app.ram)}`).join(', ');
      add(percent >= 90 || live.commit / live.commitLimit >= 0.95 ? 'error' : 'warn', 'ram', `Memoria al ${percent} %`, `Usa ${gb(used)} de ${gb(total)}.${names ? ' Lo que más ocupa: ' + names + '.' : ''}${live.paging > 300 ? ' Windows está pasando memoria al disco, y eso hace que todo se pegue.' : ''}`, ...others.slice(0, 3).map(app => ['cerrar', { programa: app.name }]));
    }
    if (heavy) {
      const need = HEAVY[heavy.name.toLowerCase()], name = label(heavy.name), short = installed < need * 1024 * 0.9;
      if (short) add(percent >= 80 ? 'error' : 'warn', 'ram', `${gb(installed)} de RAM es poco para ${name}`, `${name} trabaja bien con ${need} GB. Mientras tanto: ciérrale espacio a otros programas y dale prioridad.${/photoshop/i.test(heavy.name) ? ' En Photoshop: Edición → Preferencias → Rendimiento, deja el uso de memoria cerca de 70 %, baja los estados de historia a 20 y pon el disco de memoria virtual en un SSD con espacio.' : ''} La solución de fondo es ampliar la RAM a ${need} GB${facts?.ramSlots > arr(facts?.ramModules).length ? ' (tiene una ranura libre)' : ''}.`, ['priorizar', { programa: heavy.name }], ...(percent >= 80 ? [] : others.slice(0, 2).map(app => ['cerrar', { programa: app.name }])));
    }
    if (live.cpu >= 85) { const list = top('cpu', 5); add(live.cpu >= 95 ? 'error' : 'warn', 'cpu', `Procesador al ${Math.round(live.cpu)} %`, list.length ? 'Lo están usando: ' + list.map(app => `${label(app.name)} ${Math.round(app.cpu)} %`).join(', ') + '.' : 'Ningún programa en particular lo explica.', ...list.filter(closable).slice(0, 2).map(app => ['cerrar', { programa: app.name }])); }
    if (live.gpu >= 90) { const list = top('gpu', 10); add('warn', 'gpu', `Tarjeta gráfica al ${Math.round(live.gpu)} %`, list.length ? 'La están usando: ' + list.map(app => `${label(app.name)} ${Math.round(app.gpu)} %`).join(', ') + '.' : ''); }
    if (live.disk >= 90) { const list = top('io', 1); add('warn', 'disk', `Disco ocupado al ${Math.round(live.disk)} %`, list.length ? 'Leen o escriben más: ' + list.map(app => `${label(app.name)} ${app.io.toFixed(0)} MB/s`).join(', ') + '.' : 'Suele pasar cuando falta memoria y Windows usa el disco en su lugar.'); }
  }
  if (facts) {
    for (const volume of arr(facts.volumes)) { const percent = (volume.free / volume.size) * 100; if (volume.letter === 'C' && (volume.free < 25 * 1024 || percent < 12)) add(volume.free < 10 * 1024 ? 'error' : 'warn', 'disk', `Quedan ${gb(volume.free)} libres en C:`, 'Con poco espacio, Windows y los programas pesados se ponen lentos o fallan.', ['reparar', { id: 'cleanup' }]); }
    if (arr(facts.disks).some(disk => disk.health && disk.health !== 'Healthy')) add('error', 'disk', 'Un disco informa fallas', 'Respalda los archivos de este equipo y cambia el disco.');
    if (arr(facts.disks).some(disk => disk.media === 'HDD' && disk.system)) add('warn', 'disk', 'Windows está en un disco mecánico', 'Cambiarlo por un SSD es la mejora que más se nota.');
    const startup = arr(facts.startup).filter(item => item.enabled); if (startup.length > 10) add('warn', 'startup', `${startup.length} programas se abren con Windows`, 'Ocupan memoria todo el día. Quita los que no se usan a diario.', ...startup.filter(item => item.mine && !/onedrive|lumacast|security|forti|teams/i.test(item.name)).slice(0, 4).map(item => ['desactivar_inicio', { nombre: item.name }]));
    if (facts.uptimeDays >= 7) add('warn', 'system', `Sin reiniciar hace ${Math.floor(facts.uptimeDays)} días`, 'Reiniciar libera memoria y termina actualizaciones pendientes.');
    if (facts.pendingReboot) add('warn', 'system', 'Hay un reinicio pendiente', 'Windows Update espera un reinicio para terminar.');
    if (facts.powerPlan === 'saver') add('warn', 'cpu', 'Está en el plan «Economizador»', 'Limita la velocidad del procesador.', ['energia', { plan: 'equilibrado' }]);
    if (arr(facts.pageFiles).length === 0 && facts.pageFiles) add('warn', 'ram', 'Windows no tiene archivo de paginación', 'Cuando la RAM se llena, los programas se cierran. Actívalo en «Administrado por el sistema».');
    for (const crash of arr(facts.crashes).filter(item => item.count >= 3 && !PROTECTED.test(item.app))) add('warn', 'system', `${label(crash.app)} se cerró ${crash.count} veces en 7 días`, 'Conviene repararlo o reinstalarlo.');
  }
  const order = { error: 0, warn: 1 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return { status: findings.some(item => item.level === 'error') ? 'error' : findings.length ? 'warn' : 'ok', findings };
}

// ---- Resumen para la IA: unas 25 líneas, sin datos personales ----
function digest(facts, samples, extra = []) {
  const live = average(samples), lines = [], f = facts || {};
  lines.push(`Equipo: ${f.os || 'Windows'}; CPU ${f.cpuName || '?'} (${f.threads || '?'} hilos); RAM ${gb(f.ramInstalled || live?.ramTotal || 0)}${arr(f.ramModules).length ? ' en ' + arr(f.ramModules).length + ' de ' + (f.ramSlots || '?') + ' ranuras' : ''}; GPU ${arr(f.gpus).join(', ') || '?'}; disco ${arr(f.disks).map(disk => disk.media).join('/') || '?'}`);
  lines.push(`Encendido ${Math.floor(f.uptimeDays || 0)} días; energía ${f.powerPlan || '?'}; ${arr(f.volumes).map(volume => `${volume.letter}: ${gb(volume.free)} libres de ${gb(volume.size)}`).join(', ')}`);
  if (live) {
    lines.push(`Uso: CPU ${Math.round(live.cpu)}%, RAM ${Math.round((1 - live.ramFree / live.ramTotal) * 100)}%, memoria comprometida ${Math.round((live.commit / live.commitLimit) * 100)}%, GPU ${Math.round(live.gpu)}%, disco ${Math.round(live.disk)}%, paginación ${Math.round(live.paging)}/s`);
    const apps = live.apps.filter(app => app.ram >= 150 || app.cpu >= 3 || app.gpu >= 5).slice(0, 12);
    lines.push('Programas (RAM MB, CPU%, GPU%): ' + apps.map(app => `${app.name}${closable(app) ? '' : '*'} ${Math.round(app.ram)},${Math.round(app.cpu)},${Math.round(app.gpu)}`).join('; ') + ' (* = de Windows o protegido)');
  }
  const startup = arr(f.startup).filter(item => item.enabled && item.mine).map(item => item.name).slice(0, 12); if (startup.length) lines.push('Inicio: ' + startup.join(', '));
  const found = [...review(facts, samples).findings.map(item => item.title), ...extra].slice(0, 10); if (found.length) lines.push('Detectado: ' + found.join('; '));
  return lines.join('\n').slice(0, 2600);
}
const ANALYZE_PROMPT = 'Eres técnico de soporte Windows. Con estos datos explica a otro técnico qué está frenando el equipo. No inventes datos ni repitas la lista. Responde solo JSON: {"resumen":"máx 2 frases con la causa principal","causas":["máx 3, cortas"],"recomendaciones":["máx 4, concretas, de mayor a menor efecto, incluye ajustes dentro del programa pesado y hardware si corresponde"]}';
const planPrompt = () => 'Eliges acciones para arreglar un PC lento. Usa solo esta lista, con los nombres exactos de los datos:\n' + Object.values(ACTIONS).map(action => action.ia).filter(Boolean).join('\n') + '\nNo cierres el programa de trabajo principal (Photoshop, Excel, AutoCAD…) ni los marcados con *. Solo acciones que ataquen la causa; si ninguna sirve, lista vacía. Responde solo JSON: {"pasos":[{"accion":"","args":{},"motivo":"máx 12 palabras"}]} con máximo 5 pasos.';
// Los modelos a veces agregan texto o ``` alrededor del JSON.
function readJson(text) { const raw = String(text || ''), start = raw.indexOf('{'), end = raw.lastIndexOf('}'); try { return JSON.parse(raw.slice(start, end + 1)); } catch { return null; } }
const short = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const strings = (value, count, max) => arr(value).filter(item => typeof item === 'string').map(item => short(item, max)).filter(Boolean).slice(0, count);
function readAnalysis(text) {
  const data = readJson(text); if (!data || !short(data.resumen, 10)) throw new Error('La IA no entregó un análisis que se pueda leer. Intenta de nuevo.');
  return { summary: short(data.resumen, 500), causes: strings(data.causas, 3, 200), tips: strings(data.recomendaciones, 4, 300) };
}
function readPlan(text, state) {
  const data = readJson(text); if (!data || !Array.isArray(data.pasos)) throw new Error('La IA no entregó una solución que se pueda leer. Intenta de nuevo.');
  const seen = new Set();
  return data.pasos.filter(step => ACTIONS[step?.accion]?.ia).map(step => { const action = validAction(step.accion, step.args, state); return action && { ...action, reason: short(step.motivo, 160) }; }).filter(step => { const key = step && step.name + JSON.stringify(step.args); if (!step || seen.has(key)) return false; seen.add(key); return true; }).slice(0, 5);
}

module.exports = { ACTIONS, validAction, review, digest, average, label, closable, PROTECTED, ANALYZE_PROMPT, planPrompt, readAnalysis, readPlan };
