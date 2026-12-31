// Historial del TPM: qué registró Windows en los últimos 60 días, aunque el TPM ahora funcione. Se lee sin
// permisos de administrador. Windows guarda varios fallos como «Información» (el 17, por ejemplo), así que
// se reconocen por su número y no por su nivel ni por su texto, que cambia con el idioma.
const DAYS = 60, DAY = 86400000;
const HISTORY_SCRIPT = String.raw`$since=(Get-Date).AddDays(-60);
$all=@(Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-TPM-WMI','TPM';StartTime=$since} -MaxEvents 1500 -ErrorAction SilentlyContinue);
$ok=1032,1033,1034,1035,1036,1037,1038,1041,1282,18;
$ev=@($all | Where-Object { $_.Id -in 14,15,17,519,1025,1040 -or ($_.Level -in 1,2,3 -and $_.Id -notin $ok -and -not ($_.Id -ge 1795 -and $_.Id -le 1810)) } | Select-Object -First 200 | ForEach-Object { @{ id=$_.Id; origen=[string]$_.ProviderName; hora=$_.TimeCreated.ToString('o'); nivel=[int]$_.Level; texto=$(if ($_.Id -in 14,15,17,519,1025,1040) { '' } else { ([string]$_.Message -split "\n")[0].Trim() }) } });
$last=$all | Where-Object { $_.Id -eq 1041 } | Select-Object -First 1; $at=$null; if ($last) { $m=[string]$last.Message; $i=$m.IndexOf('{'); if ($i -ge 0) { $at=@{ hora=$last.TimeCreated.ToString('o'); json=$m.Substring($i) } } };
$boot=@(Get-WinEvent -FilterHashtable @{LogName='System';ProviderName='Microsoft-Windows-Kernel-General';Id=12;StartTime=$since} -MaxEvents 200 -ErrorAction SilentlyContinue | ForEach-Object { $_.TimeCreated.ToString('o') });
$b=Get-CimInstance Win32_BIOS; $c=Get-CimInstance Win32_ComputerSystem; $sb=(Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' -ErrorAction SilentlyContinue).UEFISecureBootEnabled;
@{ leido=(Get-Date).ToString('o'); eventos=$ev; atestacion=$at; inicios=$boot; arranque_seguro=$sb; bios=[string]$b.SMBIOSBIOSVersion; bios_fecha=$(if ($b.ReleaseDate) { $b.ReleaseDate.ToString('yyyy-MM-dd') } else { '' }); equipo=([string]$c.Manufacturer + ' ' + [string]$c.SystemFamily).Trim() }`;

const arr = value => (Array.isArray(value) ? value : value == null ? [] : [value]);
const KINDS = {
  14: { level: 'error', text: 'El TPM tuvo un error del que Windows no pudo recuperarse.' },
  15: { level: 'error', text: 'El TPM tuvo un error de hardware y Windows dejó de usarlo hasta reiniciar.' },
  17: { level: 'warn', text: 'El TPM no pudo ejecutar un comando que le pidió Windows o un programa.' },
  519: { level: 'warn', text: 'Se borró el TPM.' },
  1025: { level: 'ok', text: 'El TPM quedó preparado y listo para usarse.' },
  1040: { level: 'error', text: 'El TPM no pasó la verificación de seguridad de Windows.' }
};
// Lo que Windows revisa para saber si el equipo pasa una verificación del TPM.
const FIELDS = {
  TpmPresent: 'no se encuentra el TPM', TpmMeetsMinimumVersion: 'la versión del TPM es menor a 2.0', TpmIsResponsive: 'el TPM no responde',
  EkCertIsAvailable: 'falta el certificado del fabricante del TPM', AttestationCertIsAvailable: 'falta el certificado de verificación',
  TcgLogFound: 'falta el registro de arranque', PcrsMatchTcgLog: 'el registro de arranque no coincide con el TPM'
};
function readAttestation(raw) {
  try {
    const data = JSON.parse(raw.json), bad = [...arr(data.Required), ...arr(data.Expected)].filter(item => item.Value !== item.DesiredValue).map(item => item.Field);
    if (typeof data.HealthStatus !== 'string') return null;
    // Sin nombres de campo conocidos se confía en el veredicto de Windows.
    return { ok: data.HealthStatus === 'Attestable', time: raw.hora, fields: bad, reasons: bad.map(field => FIELDS[field] || field) };
  } catch { return null; }
}
// Junta lo ocurrido por día y por tipo, de lo más nuevo a lo más viejo, y marca los reinicios que vinieron después.
function readHistory(raw, now = Date.now()) {
  if (!raw || raw.error || !raw.leido) return null;
  const boots = arr(raw.inicios).map(Date.parse).filter(Number.isFinite);
  const events = arr(raw.eventos).map(item => ({ id: Number(item.id), time: Date.parse(item.hora), ...(KINDS[item.id] || { level: item.nivel === 3 ? 'warn' : 'error', text: String(item.texto || 'Windows registró un error del TPM.').slice(0, 220) }) })).filter(item => Number.isFinite(item.time) && now - item.time < DAYS * DAY).sort((a, b) => b.time - a.time);
  // «Quedó preparado» se registra en casi cada encendido: solo cuenta si viene después de un fallo o de borrarlo.
  const useful = events.filter(item => item.level !== 'ok' || events.some(other => [519, 1040, 14, 15].includes(other.id) && item.time >= other.time && item.time - other.time < DAY));
  const groups = [];
  for (const event of useful) {
    const same = groups.find(group => group.id === event.id && group.text === event.text && new Date(group.time).toDateString() === new Date(event.time).toDateString());
    if (same) { same.count++; continue; }
    const boot = event.level === 'ok' ? undefined : boots.find(time => time > event.time && time - event.time < 45 * 60000);
    groups.push({ id: event.id, level: event.level, text: event.text, time: event.time, count: 1, restart: boot ? Math.max(1, Math.round((boot - event.time) / 60000)) : 0 });
  }
  const count = id => events.filter(item => item.id === id).length, last = id => events.find(item => item.id === id)?.time || 0;
  return {
    read: raw.leido, attestation: raw.atestacion ? readAttestation(raw.atestacion) : null, secureBoot: raw.arranque_seguro == null ? null : Number(raw.arranque_seguro) === 1,
    bios: { version: String(raw.bios || ''), date: String(raw.bios_fecha || ''), model: String(raw.equipo || '') },
    failed: { count: count(17), last: last(17) }, hardware: { count: count(14) + count(15), last: Math.max(last(14), last(15)) }, cleared: last(519), rejected: { count: count(1040), last: last(1040) },
    timeline: groups.slice(0, 20)
  };
}
const day = time => new Date(time).toLocaleDateString('es-CL', { day: 'numeric', month: 'long' });
// Problemas que solo se ven en el historial. `bios`: lo que queda es actualizar el firmware.
function historyProblems(history, now = Date.now()) {
  if (!history) return [];
  const list = [], { attestation, failed, hardware } = history, recent = time => time && now - time < 30 * DAY;
  if (attestation && !attestation.ok) {
    const certificate = attestation.fields.some(field => /Cert/.test(field));
    list.push({ id: 'attestation', level: 'error', title: 'El TPM no pasa la verificación de seguridad', detail: `Es la revisión que usan algunos juegos y programas antes de abrir. Windows indica: ${attestation.reasons.join(', ') || 'un error en un componente'}.` + (certificate ? ' LumaCast vuelve a preparar el TPM para que Windows descargue el certificado; hace falta internet.' : ''), fix: 'prepare', bios: true, steps: ['Presiona «Arreglar ahora» con internet conectado.', 'Reinicia el equipo y revisa de nuevo.', 'Si sigue igual, usa «Buscar BIOS nueva»: el TPM de los procesadores AMD e Intel se corrige con la BIOS.'] });
  }
  if (recent(hardware.last)) list.push({ id: 'hardware', level: 'error', title: 'El TPM tuvo errores de hardware', detail: `${hardware.count} en los últimos 60 días; el último, el ${day(hardware.last)}. Lo que suele corregirlo es actualizar la BIOS.`, bios: true });
  if (failed.count >= 3 && recent(failed.last)) list.push({ id: 'repeated', level: 'warn', title: `El TPM falló ${failed.count} veces en los últimos 60 días`, detail: `La última fue el ${day(failed.last)}. Ahora funciona, pero ese fallo puede hacer que un juego o un programa diga que hay un problema con el TPM. Windows no guarda qué programa lo pidió. Lo que suele corregirlo es instalar la última BIOS del fabricante.`, bios: true });
  return list;
}
// Lo que piden los juegos y programas que revisan el TPM. ok: true, false o null (sin datos).
function readiness(report, history, now = Date.now()) {
  const known = report && report.admin !== false, at = history?.attestation, has = field => (at ? !at.fields.includes(field) : null), version = String(report?.specVersion || '');
  const usable = known ? !!report.present && report.enabled !== false && report.activated !== false && report.ready !== false : has('TpmPresent');
  const modern = known && version ? /^2\./.test(version) : has('TpmMeetsMinimumVersion');
  const present = usable == null && modern == null ? null : usable !== false && modern !== false;
  const age = Date.parse(history?.bios.date || ''), months = Number.isFinite(age) ? Math.floor((now - age) / (30.4 * DAY)) : null;
  const clean = history ? !(Math.max(history.failed.last, history.hardware.last, history.rejected.last) > now - 30 * DAY) : null;
  return [
    { id: 'tpm', label: 'TPM 2.0 activo', ok: present, text: present ? 'Activo y listo' : present === false ? 'Apagado, sin preparar o antiguo' : 'Sin datos' },
    { id: 'secure-boot', label: 'Arranque seguro', ok: history?.secureBoot ?? null, text: history?.secureBoot ? 'Activado' : history?.secureBoot === false ? 'Desactivado en la BIOS' : 'Sin datos' },
    { id: 'attestation', label: 'Verificación del TPM', ok: at ? at.ok : null, text: at ? (at.ok ? 'La pasa' : 'No la pasa') : 'Windows aún no la hizo' },
    { id: 'clean', label: 'Sin fallos en 30 días', ok: clean, text: clean == null ? 'Sin datos' : clean ? 'Sin fallos' : 'Hubo fallos' },
    { id: 'bios', label: 'BIOS', ok: months == null ? null : months < 12, text: history?.bios.version ? history.bios.version + (months == null ? '' : months < 1 ? ' · de este mes' : months === 1 ? ' · hace 1 mes' : ` · hace ${months} meses`) : 'Sin datos' }
  ];
}
// Para avisar antes de que un juego se queje: lo último malo que siga pendiente, una sola vez por cada fallo.
function warning(history, seen = 0, now = Date.now()) {
  const problem = historyProblems(history, now)[0]; if (!problem) return null;
  const time = problem.id === 'attestation' ? Math.max(history.rejected.last, Date.parse(history.attestation.time) || 0) : problem.id === 'hardware' ? history.hardware.last : history.failed.last;
  // La verificación se repite varias veces al día: si ya se avisó de ella, no se insiste en una semana.
  return time > seen + (problem.id === 'attestation' ? 7 * DAY : 0) ? { time, problem } : null;
}
module.exports = { HISTORY_SCRIPT, readHistory, readAttestation, historyProblems, readiness, warning, DAYS };
