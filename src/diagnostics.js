// Diagnóstico del PC: interpreta el informe del servicio (src: native/updates-service/Drivers.cs) en
// categorías con estado (bien / revisar / problema), datos y hallazgos con su solución en LumaCast.
const GB = 1024 ** 3;
const gb = bytes => (bytes / GB >= 100 ? Math.round(bytes / GB) : (bytes / GB).toFixed(1).replace('.', ',')) + ' GB';
const arr = value => (Array.isArray(value) ? value : value == null ? [] : [value]);
const days = (iso, now) => (iso ? Math.floor((now - Date.parse(iso)) / 86400000) : null);
const DEVICE_CODES = { 1: 'está mal configurado', 3: 'tiene el controlador dañado o le falta memoria', 10: 'no puede iniciar', 12: 'no encuentra recursos libres', 14: 'necesita reiniciar el equipo', 18: 'necesita reinstalar su controlador', 19: 'tiene la configuración dañada en el registro', 21: 'se está quitando', 22: 'está deshabilitado', 24: 'no está presente o no funciona bien', 28: 'no tiene controlador instalado', 31: 'no funciona bien (Windows no pudo cargar su controlador)', 32: 'tiene su controlador deshabilitado', 37: 'no pudo iniciar su controlador', 39: 'tiene el controlador dañado o ausente', 43: 'fue detenido por Windows porque informó problemas', 45: 'no está conectado', 48: 'tiene un controlador bloqueado por problemas conocidos', 52: 'tiene un controlador sin firma válida' };

function category(id, title) { return { id, title, status: 'ok', facts: [], findings: [] }; }
function find(cat, level, text, action) {
  cat.findings.push(action ? { level, text, action } : { level, text });
  if (level === 'error' || (level === 'warn' && cat.status === 'ok')) cat.status = level;
}

function diagnose(report, { now = Date.now() } = {}) {
  if (!report || typeof report !== 'object') return null;
  const cats = [];
  const sys = report.system || {}, cpu = report.cpu || {}, mem = report.memory || {}, net = report.network || {}, audio = report.audio || {}, stab = report.stability || {}, sec = report.security || {}, soft = report.software || {}, full = report.full || null;

  const system = category('system', 'Sistema');
  system.facts.push(['Equipo', [sys.maker, sys.model].filter(Boolean).join(' ') || '—'], ['Windows', [sys.os, sys.build && 'compilación ' + sys.build].filter(Boolean).join(' · ')], ['BIOS', [sys.bios, sys.biosDate].filter(Boolean).join(' · ') || '—']);
  const up = days(sys.boot, now);
  if (up != null) system.facts.push(['Encendido desde hace', up < 1 ? 'menos de un día' : up + (up === 1 ? ' día' : ' días')]);
  if (sys.activated === false) find(system, 'warn', 'Windows no aparece activado. Avisa a TI.');
  if (sys.pendingReboot) find(system, 'warn', 'Hay un reinicio pendiente de Windows Update: reinicia cuando puedas.');
  else if (up >= 7) find(system, 'warn', `El equipo no se reinicia hace ${up} días. Reiniciar de vez en cuando libera memoria y termina actualizaciones.`);
  cats.push(system);

  const proc = category('cpu', 'Procesador');
  proc.facts.push(['Modelo', cpu.name || '—'], ['Núcleos', cpu.cores ? `${cpu.cores} núcleos · ${cpu.threads} hilos` : '—'], ['Uso ahora', cpu.load != null ? cpu.load + ' %' : '—']);
  if (cpu.temperature != null) proc.facts.push(['Temperatura', cpu.temperature + ' °C']);
  if (cpu.load >= 85) find(proc, 'warn', `El procesador está al ${cpu.load} %: hay algún programa usando mucho. Revisa el Administrador de tareas.`);
  if (cpu.temperature >= 90) find(proc, 'error', `Temperatura muy alta (${cpu.temperature} °C): limpia las salidas de aire y usa el equipo sobre una superficie dura.`);
  else if (cpu.temperature >= 80) find(proc, 'warn', `Temperatura alta (${cpu.temperature} °C).`);
  if (cpu.cores && cpu.cores <= 2) find(proc, 'warn', 'Procesador de 2 núcleos: con Excel, Outlook y el navegador abiertos el equipo se va a sentir lento.');
  cats.push(proc);

  const ram = category('memory', 'Memoria RAM');
  const modules = arr(mem.modules);
  ram.facts.push(['Total', mem.total ? gb(mem.total) : '—'], ['Libre ahora', mem.free ? gb(mem.free) : '—'], ['Módulos', modules.length ? modules.map(m => `${gb(m.size)}${m.speed ? ' · ' + m.speed + ' MHz' : ''}`).join(' + ') : '—']);
  if (mem.total && mem.total < 7.5 * GB) find(ram, 'warn', `Tiene ${gb(mem.total)} de RAM: para trabajar con varios programas a la vez se recomiendan 16 GB (mínimo 8 GB).`);
  if (mem.committedPercent >= 90) find(ram, 'warn', `La memoria está casi llena (${mem.committedPercent} % en uso). Cierra programas o pestañas que no uses.`);
  const test = mem.lastTest && mem.lastTest.message ? mem.lastTest : null;
  if (test) {
    const bad = /error|falla|problema/i.test(test.message) && !/no se (detectaron|encontraron)|no errors|sin errores/i.test(test.message);
    ram.facts.push(['Última prueba de RAM', test.time ? new Date(test.time).toLocaleDateString('es-CL') : '—']);
    find(ram, bad ? 'error' : 'ok', bad ? 'La prueba de memoria de Windows encontró errores: la RAM puede estar fallando. Avisa a TI.' : 'La última prueba de memoria de Windows no encontró errores.');
  } else find(ram, 'info', 'Para revisar la RAM a fondo, programa la prueba de memoria de Windows (se hace al reiniciar, unos 15 minutos).', 'memory-test');
  cats.push(ram);

  const disk = category('disk', 'Disco');
  for (const d of arr(report.disks)) {
    disk.facts.push([d.name || 'Disco', [d.media === 'SSD' ? 'SSD' : d.media === 'HDD' ? 'Disco mecánico (HDD)' : d.media, d.bus, d.size ? gb(d.size) : '', d.health === 'Healthy' ? 'sano' : d.health].filter(Boolean).join(' · ')]);
    if (d.health && d.health !== 'Healthy') find(disk, 'error', `El disco «${d.name}» informa estado «${d.health}»: respalda tus archivos y avisa a TI.`);
    if (d.wear >= 90) find(disk, 'error', `El SSD «${d.name}» está al final de su vida útil (${d.wear} % de desgaste).`);
    else if (d.wear >= 70) find(disk, 'warn', `El SSD «${d.name}» tiene ${d.wear} % de desgaste.`);
    if (d.readErrors > 0 || d.writeErrors > 0) find(disk, 'warn', `El disco registró errores de lectura o escritura (${(d.readErrors || 0) + (d.writeErrors || 0)}).`);
    if (d.temperature >= 70) find(disk, 'warn', `El disco está caliente (${d.temperature} °C).`);
    if (d.media === 'HDD') find(disk, 'info', 'Es un disco mecánico: cambiarlo por un SSD haría el equipo varias veces más rápido.');
  }
  for (const v of arr(report.volumes)) {
    const pct = v.size ? Math.round((v.free / v.size) * 100) : 100;
    disk.facts.push([`Unidad ${v.letter}:`, `${gb(v.free)} libres de ${gb(v.size)} (${pct} %)`]);
    if (v.letter === 'C' && (v.free < 10 * GB || pct < 8)) find(disk, 'error', `Queda muy poco espacio en C: (${gb(v.free)}). Windows y los programas se ponen lentos o fallan.`, 'fix:cleanup');
    else if (v.letter === 'C' && (v.free < 25 * GB || pct < 15)) find(disk, 'warn', `Queda poco espacio en C: (${gb(v.free)}).`, 'fix:cleanup');
    if (v.health && v.health !== 'Healthy') find(disk, 'error', `La unidad ${v.letter}: tiene errores en su sistema de archivos.`, 'diag:full');
  }
  const events = arr(report.diskEvents);
  const badBlocks = events.filter(e => e.id === 7).length, retries = events.filter(e => e.id === 51 || e.id === 153 || e.id === 129).length, fsErrors = events.filter(e => /ntfs/i.test(e.provider) && (e.id === 55 || e.id === 98)).length;
  if (badBlocks) find(disk, 'error', `Windows registró ${badBlocks} sectores dañados en el último mes: respalda tus archivos y avisa a TI.`);
  if (fsErrors) find(disk, 'warn', 'Windows detectó errores en el sistema de archivos este mes. El test completo revisa el disco.', 'diag:full');
  if (retries) find(disk, 'warn', `El disco tuvo ${retries} avisos de lectura o escritura reintentada en el último mes (${new Date(events.find(e => e.id === 51 || e.id === 153 || e.id === 129).time).toLocaleDateString('es-CL')}). Si se repiten, puede ser el disco o su controlador.`, 'drivers');
  cats.push(disk);

  const gpu = category('gpu', 'Gráficos');
  for (const g of arr(report.gpus)) {
    gpu.facts.push([g.name, [g.version && 'controlador ' + g.version, g.date, g.width ? `${g.width}×${g.height}` : ''].filter(Boolean).join(' · ')]);
    if (g.problem) find(gpu, 'error', `«${g.name}» ${DEVICE_CODES[g.problem] || 'tiene un error (código ' + g.problem + ')'}.`, 'drivers');
    else if (days(g.date, now) > 730) find(gpu, 'info', `El controlador de «${g.name}» tiene más de 2 años.`, 'drivers');
  }
  cats.push(gpu);

  if (report.battery) {
    const b = report.battery, bat = category('battery', 'Batería');
    bat.facts.push(['Carga', b.charge + ' %']);
    if (b.full && b.design) {
      const health = Math.round((b.full / b.design) * 100);
      bat.facts.push(['Capacidad', `${health} % de la original`]);
      if (health < 50) find(bat, 'error', `La batería conserva solo el ${health} % de su capacidad: conviene cambiarla.`);
      else if (health < 70) find(bat, 'warn', `La batería conserva el ${health} % de su capacidad original.`);
    }
    cats.push(bat);
  }

  const network = category('network', 'Red e internet');
  const adapters = arr(net.adapters), upAdapters = adapters.filter(a => a.status === 'Up');
  for (const a of adapters) network.facts.push([a.name, `${a.description} · ${a.status === 'Up' ? 'conectado, ' + a.speed : 'desconectado'}`]);
  network.facts.push(['Router', net.gatewayMs != null ? net.gatewayMs + ' ms' : 'sin respuesta'], ['Internet', net.internetMs != null ? net.internetMs + ' ms' : 'sin respuesta'], ['DNS', net.dns ? 'funciona' : 'no responde']);
  if (!upAdapters.length) find(network, 'error', 'No hay ninguna conexión de red activa (ni cable ni Wi-Fi).', 'fix:network');
  else if (net.internetMs == null && net.gatewayMs == null) find(network, 'error', 'El router no responde: revisa el Wi-Fi o el cable.', 'fix:network');
  else if (net.internetMs == null) find(network, 'error', 'Hay red local pero no internet.', 'fix:network');
  else if (!net.dns) find(network, 'error', 'Internet responde pero los nombres de sitios (DNS) no: las páginas no cargan.', 'fix:network');
  else if (net.gatewayMs >= 40) find(network, 'warn', `El router tarda ${net.gatewayMs} ms en responder: la señal Wi-Fi es débil o hay interferencia.`, 'internet');
  if (upAdapters.length) find(network, 'info', 'Para medir la velocidad y la estabilidad, usa Internet y conexiones.', 'internet');
  cats.push(network);

  const sound = category('audio', 'Sonido');
  const endpoints = arr(audio.endpoints), devices = arr(audio.devices);
  sound.facts.push(['Dispositivos', devices.map(d => d.name).join(' · ') || '—'], ['Salidas y micrófonos', endpoints.filter(e => e.status === 'OK').map(e => e.name).join(' · ') || 'ninguno activo']);
  for (const s of arr(audio.services)) if (!s.running) find(sound, 'error', `El servicio de audio de Windows (${s.name}) está detenido: no habrá sonido.`, 'fix:audio');
  for (const d of devices) if (d.status && d.status !== 'OK') find(sound, 'error', `«${d.name}» tiene un problema.`, 'drivers');
  if (devices.length && !endpoints.some(e => e.status === 'OK')) find(sound, 'warn', 'No hay parlantes, audífonos ni micrófonos activos.');
  find(sound, 'info', 'Prueba los parlantes con «Probar sonido».', 'sound-test');
  cats.push(sound);

  const dev = category('devices', 'Dispositivos');
  const problems = arr(report.problemDevices);
  dev.facts.push(['Con problemas', String(problems.length)]);
  for (const p of problems) find(dev, p.code === 22 ? 'info' : 'error', `«${p.name || p.id}» ${DEVICE_CODES[p.code] || 'tiene un error (código ' + p.code + ')'}.`, p.code === 22 ? undefined : 'drivers');
  cats.push(dev);

  const stability = category('stability', 'Estabilidad');
  stability.facts.push(['Índice de estabilidad', stab.index != null ? String(stab.index).replace('.', ',') + ' de 10' : '—'], ['Pantallazos azules (30 días)', String(stab.blueScreens || 0)], ['Apagados inesperados (30 días)', String(stab.unexpectedShutdowns || 0)]);
  if (stab.blueScreens) find(stability, 'error', `Hubo ${stab.blueScreens} pantallazos azules este mes. Suele ser un controlador o la RAM.`, 'drivers');
  if (stab.hardwareErrors) find(stability, 'error', `Windows registró ${stab.hardwareErrors} errores de hardware este mes.`, 'memory-test');
  if (stab.unexpectedShutdowns) find(stability, 'warn', `El equipo se apagó sin cerrar Windows ${stab.unexpectedShutdowns} ${stab.unexpectedShutdowns === 1 ? 'vez' : 'veces'} este mes (corte de luz, batería o bloqueo).`);
  if (stab.index != null && stab.index < 3) find(stability, 'error', 'Windows está muy inestable últimamente.', 'fix:system-files');
  else if (stab.index != null && stab.index < 5) find(stability, 'warn', 'Windows tuvo varios fallos últimamente.', 'fix:system-files');
  const crashes = arr(stab.appCrashes).filter(c => c.count >= 3);
  for (const c of crashes) find(stability, 'warn', `«${c.app}» se cerró inesperadamente ${c.count} veces en 2 semanas.`);
  cats.push(stability);

  const security = category('security', 'Seguridad');
  const av = arr(sec.antivirus);
  security.facts.push(['Antivirus', av.join(' · ') || 'ninguno'], ['Firewall', arr(sec.firewall).every(f => f.enabled) ? 'activo' : 'con perfiles apagados'], ['Arranque seguro', sec.secureBoot === true ? 'activo' : sec.secureBoot === false ? 'apagado' : 'sin datos'], ['TPM', sec.tpmReady === true ? 'listo' : sec.tpmReady === false ? 'no está listo' : 'sin datos']);
  if (!av.length && sec.defenderRealtime === false) find(security, 'error', 'No hay antivirus activo.');
  if (av.some(name => /defender/i.test(name)) && av.length === 1 && sec.defenderRealtime === false) find(security, 'error', 'La protección en tiempo real de Microsoft Defender está apagada.');
  if (sec.defenderEnabled && sec.defenderSignatureAge > 7) find(security, 'warn', `Las definiciones del antivirus tienen ${sec.defenderSignatureAge} días.`, 'osupdates');
  if (arr(sec.firewall).some(f => !f.enabled)) find(security, 'warn', 'Hay perfiles del firewall de Windows apagados.');
  if (sec.secureBoot === false) find(security, 'warn', 'El arranque seguro está apagado en la BIOS.');
  if (sec.tpmReady === false) find(security, 'warn', 'El TPM no está listo.', 'tpm');
  cats.push(security);

  const software = category('software', 'Software y servicios');
  const lastUpdate = days(soft.lastUpdate, now);
  software.facts.push(['Programas instalados', String(soft.programs ?? '—')], ['Programas al iniciar', String(soft.startup ?? '—')], ['Última actualización de Windows', lastUpdate == null ? '—' : lastUpdate <= 0 ? 'hoy' : `hace ${lastUpdate} días`]);
  if (lastUpdate > 45) find(software, 'warn', `Windows no se actualiza hace ${lastUpdate} días.`, 'osupdates');
  if (soft.startup > 15) find(software, 'warn', `Hay ${soft.startup} programas que arrancan con Windows: hacen más lento el inicio.`);
  for (const s of arr(report.services)) {
    if (s.start === 'Disabled' && ['wuauserv', 'BITS', 'Spooler', 'Audiosrv', 'Dhcp', 'Dnscache', 'W32Time'].includes(s.name)) find(software, 'warn', `El servicio «${s.display}» está deshabilitado.`, s.name === 'Spooler' ? 'fix:printer' : s.name === 'W32Time' ? 'fix:time' : ['wuauserv', 'BITS'].includes(s.name) ? 'fix:windows-update' : undefined);
    else if (s.start === 'Auto' && s.state !== 'Running' && !['wuauserv', 'BITS', 'W32Time'].includes(s.name)) find(software, s.name === 'Spooler' ? 'warn' : 'error', `El servicio «${s.display}» está detenido.`, s.name === 'Spooler' ? 'fix:printer' : s.name === 'Audiosrv' ? 'fix:audio' : ['Dhcp', 'Dnscache'].includes(s.name) ? 'fix:network' : undefined);
  }
  cats.push(software);

  if (full) {
    const perf = category('performance', 'Rendimiento (test completo)');
    const w = full.winsat || {};
    const score = value => (value ? String(value).replace('.', ',') + ' de 9,9' : '—');
    perf.facts.push(['Procesador', score(w.cpu)], ['Memoria', score(w.memory)], ['Disco', score(w.disk)], ['Gráficos', score(w.graphics)]);
    if (!w.cpu) find(perf, 'info', 'Windows no pudo medir el rendimiento (por ejemplo, con el equipo a batería). Conéctalo al cargador y repite el test completo.');
    if (w.disk && w.disk < 6) find(perf, 'warn', 'El disco es lento: es lo que más frena al equipo.');
    if (w.memory && w.memory < 5.5) find(perf, 'warn', 'La memoria es lenta para el uso de oficina actual.');
    const scan = String(full.volumeScan || '');
    perf.facts.push(['Revisión del disco C:', /NoErrorsFound/i.test(scan) ? 'sin errores' : scan || '—']);
    if (scan && !/NoErrorsFound/i.test(scan)) find(perf, 'warn', 'La revisión del disco C: encontró errores: se reparan al reiniciar con «chkdsk».');
    perf.facts.push(['Componentes de Windows', full.componentStore === 0 ? 'sin daños' : 'con daños']);
    if (full.componentStore != null && full.componentStore !== 0) find(perf, 'warn', 'Los componentes de Windows tienen daños.', 'fix:system-files');
    cats.push(perf);
  }

  for (const cat of cats) if (!cat.findings.some(f => f.level !== 'info' && f.level !== 'ok') && cat.status === 'ok' && !cat.findings.length) cat.findings.push({ level: 'ok', text: 'Todo bien.' });
  const errors = cats.filter(c => c.status === 'error').length, warns = cats.filter(c => c.status === 'warn').length;
  const status = errors ? 'error' : warns ? 'warn' : 'ok';
  const title = status === 'ok' ? 'El PC está bien' : status === 'warn' ? `El PC está bien, con ${warns} ${warns === 1 ? 'cosa' : 'cosas'} para revisar` : `Hay ${errors} ${errors === 1 ? 'problema' : 'problemas'} para solucionar`;
  return { status, title, categories: cats, full: !!full };
}

module.exports = { diagnose, DEVICE_CODES };
