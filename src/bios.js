// Actualización de la BIOS (firmware). Solo por canales oficiales: Windows Update, si el fabricante
// publicó ahí la de este modelo, o el programa oficial de la marca. LumaCast nunca descarga archivos de
// BIOS sueltos: uno equivocado puede dejar el equipo sin encender.
const ps = value => "'" + String(value).replace(/'/g, "''") + "'";
const GUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Solo lee: modelo, versión, corriente, BitLocker y si Windows Update ofrece firmware.
const READ_SCRIPT = String.raw`$b=Get-CimInstance Win32_BIOS; $c=Get-CimInstance Win32_ComputerSystem; $m=Get-CimInstance Win32_BaseBoard; $bat=@(Get-CimInstance Win32_Battery);
$ac=$true; try { Add-Type -AssemblyName System.Windows.Forms; $ac=([System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus -ne 'Offline') } catch {}
$bl=$null; try { $v=(New-Object -ComObject Shell.Application).NameSpace($env:SystemDrive).Self.ExtendedProperty('System.Volume.BitLockerProtection'); $bl=($v -in 1,3,5,6) } catch {}
$fw=@(); $wu=''; try { $s=(New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher(); $r=$s.Search("IsInstalled=0 and Type='Driver'"); foreach ($u in $r.Updates) { if ("$($u.DriverClass)" -match 'firmware') { $fw += @{ id=$u.Identity.UpdateID; titulo=[string]$u.Title; fabricante=[string]$u.DriverManufacturer } } } } catch { $wu='No se pudo consultar Windows Update.' }
@{ fabricante=[string]$c.Manufacturer; modelo=[string]$c.Model; familia=[string]$c.SystemFamily; placa=[string]$m.Manufacturer + ' ' + [string]$m.Product; version=[string]$b.SMBIOSBIOSVersion; fecha=$(if ($b.ReleaseDate) { $b.ReleaseDate.ToString('yyyy-MM-dd') } else { '' }); enchufado=$ac; bateria=$(if ($bat.Count) { [int]$bat[0].EstimatedChargeRemaining } else { $null }); bitlocker=$bl; firmware=$fw; aviso=$wu }`;

const VENDORS = [
  { match: /dell|alienware/i, name: 'Dell Command | Update', winget: 'Dell.CommandUpdate', files: ['Dell\\CommandUpdate\\DellCommandUpdate.exe'], page: 'https://www.dell.com/support/home', steps: 'pulsa «Comprobar», deja marcada la BIOS e instala' },
  // Lenovo de hogar (IdeaPad, LOQ, Legion, Yoga): Vantage, de Microsoft Store. System Update es para Think.
  { match: /lenovo/i, home: true, name: 'Lenovo Vantage', store: '9WZDNCRFJ4MV', app: 'E046963F.LenovoCompanion_k1h2ywk1493x8!App', page: 'https://support.lenovo.com', steps: 'entra a «Actualización del sistema», busca, marca la BIOS e instala' },
  { match: /lenovo/i, name: 'Lenovo System Update', winget: 'Lenovo.SystemUpdate', files: ['Lenovo\\System Update\\tvsu.exe'], page: 'https://support.lenovo.com', steps: 'busca actualizaciones, marca la BIOS e instala' },
  { match: /^hp|hewlett/i, name: 'HP Image Assistant', winget: 'HP.ImageAssistant', files: ['HP\\HPIA\\HPImageAssistant.exe'], page: 'https://support.hp.com/drivers', steps: 'analiza el equipo, marca la BIOS e instala. En los HP de hogar usa HP Support Assistant' },
  { match: /asus/i, name: 'MyASUS', page: 'https://www.asus.com/support/' },
  { match: /acer|gateway|packard/i, name: 'el soporte de Acer', page: 'https://www.acer.com/support' },
  { match: /micro-star|msi/i, name: 'el soporte de MSI', page: 'https://www.msi.com/support' },
  { match: /gigabyte/i, name: 'el soporte de Gigabyte', page: 'https://www.gigabyte.com/Support' },
  { match: /samsung/i, name: 'Samsung Update', page: 'https://www.samsung.com/support/' },
  { match: /huawei/i, name: 'PC Manager', page: 'https://consumer.huawei.com/support/' }
];

// Se vuelve a revisar justo antes de escribir la BIOS: enchufado y con batería. BitLocker se pausa por
// un solo reinicio, como recomiendan Microsoft y los fabricantes, para que no pida la clave.
const GUARD = String.raw`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms; $p=[System.Windows.Forms.SystemInformation]::PowerStatus; if ($p.PowerLineStatus -eq 'Offline') { throw 'Conecta el cargador antes de actualizar la BIOS.' }; if (@(Get-CimInstance Win32_Battery).Count -and $p.BatteryLifePercent -lt 0.3) { throw 'La batería debe tener al menos 30 %.' };
$v=$null; try { $v=Get-BitLockerVolume -MountPoint $env:SystemDrive } catch {}; if ($v -and "$($v.ProtectionStatus)" -eq 'On') { Suspend-BitLocker -MountPoint $env:SystemDrive -RebootCount 1 | Out-Null; 'BitLocker en pausa hasta el próximo reinicio.' };
`;

// Qué hacer en este equipo: { blocked } o la tarea para el botón del usuario.
function plan(info) {
  if (!info || info.error || !info.fabricante) return { blocked: info?.error || 'No se pudo leer la información de la BIOS.' };
  const model = [info.fabricante, info.familia || info.modelo].filter(Boolean).join(' '), current = 'BIOS actual ' + (info.version || 'desconocida') + (info.fecha ? ' (' + info.fecha + ')' : '');
  if (info.enchufado === false) return { blocked: 'El equipo está usando la batería. Conecta el cargador y vuelve a pedirlo: si se apaga durante la actualización, puede no volver a encender.' };
  if (Number.isFinite(info.bateria) && info.bateria < 30) return { blocked: 'La batería tiene ' + info.bateria + ' %. Cárgala a más de 30 % y vuelve a pedirlo.' };
  const care = ' Guarda tu trabajo, deja el cargador puesto y no apagues el equipo.' + (info.bitlocker ? ' BitLocker se pausa solo hasta el próximo reinicio.' : '');
  const found = (Array.isArray(info.firmware) ? info.firmware : info.firmware ? [info.firmware] : []).filter(item => GUID.test(item?.id || ''));
  if (found.length) return {
    via: 'windows-update', admin: true, label: 'Actualizar BIOS',
    description: `Actualizar el firmware de ${model} con la versión oficial de Windows Update: ${found.map(item => item.titulo).join(', ')}. ${current}. Se termina de instalar al reiniciar.` + care,
    command: GUARD + `$ids=@(${found.map(item => ps(item.id)).join(',')}); $s=New-Object -ComObject Microsoft.Update.Session; $r=$s.CreateUpdateSearcher().Search("IsInstalled=0 and Type='Driver'"); $c=New-Object -ComObject Microsoft.Update.UpdateColl; foreach ($u in $r.Updates) { if ($ids -contains $u.Identity.UpdateID) { if (-not $u.EulaAccepted) { $u.AcceptEula() }; [void]$c.Add($u) } }; if (-not $c.Count) { throw 'Windows Update ya no ofrece esta actualización.' }; $d=$s.CreateUpdateDownloader(); $d.Updates=$c; [void]$d.Download(); $i=$s.CreateUpdateInstaller(); $i.Updates=$c; $o=$i.Install(); if ($o.ResultCode -notin 2,3) { throw ('No se pudo instalar (resultado ' + $o.ResultCode + ').') }; 'Firmware preparado. Reinicia el equipo para terminar; no lo apagues mientras se actualiza.'`
  };
  const fits = item => !item.home || !/think/i.test(info.familia || '');
  const vendor = VENDORS.find(item => fits(item) && item.match.test(info.fabricante)) || VENDORS.find(item => item.match.test(info.placa || ''));
  if (vendor?.store) return {
    via: 'fabricante', admin: false, label: 'Abrir ' + vendor.name,
    description: `Windows Update no ofrece una BIOS para ${model}. Instalar (si falta) y abrir ${vendor.name}, la app oficial de la marca: ahí ${vendor.steps}. ${current}.` + care,
    command: `$id=${ps(vendor.app)}; $has={ @(Get-StartApps | Where-Object AppID -eq $id).Count -gt 0 }; if (-not (& $has)) { winget install --id ${vendor.store} --source msstore --silent --accept-source-agreements --accept-package-agreements | Out-Null }; if (& $has) { Start-Process ('shell:AppsFolder\\' + $id); 'Se abrió ${vendor.name}.' } else { Start-Process ${ps(vendor.page)}; 'No se pudo instalar ${vendor.name}; se abrió la página oficial.' }`
  };
  if (vendor?.winget) return {
    via: 'fabricante', admin: false, label: 'Abrir ' + vendor.name,
    description: `Windows Update no ofrece una BIOS para ${model}. Instalar (si falta) y abrir ${vendor.name}, el programa oficial de la marca: ahí ${vendor.steps}. ${current}.` + care,
    command: `$f=@(${vendor.files.map(file => ps(file)).join(',')}); function Find-Tool { foreach ($r in $env:ProgramFiles, \${env:ProgramFiles(x86)}) { foreach ($x in $f) { $p=Join-Path $r $x; if (Test-Path $p) { return $p } } } }; $e=Find-Tool; if (-not $e) { winget install --id ${vendor.winget} -e --source winget --silent --accept-source-agreements --accept-package-agreements | Out-Null; $e=Find-Tool }; if ($e) { Start-Process $e; 'Se abrió ${vendor.name}.' } else { Start-Process ${ps(vendor.page)}; 'No se pudo instalar ${vendor.name}; se abrió la página oficial.' }`
  };
  const page = vendor?.page || 'https://www.bing.com/search?q=' + encodeURIComponent('soporte oficial BIOS ' + (info.placa?.trim() || model));
  return {
    via: 'pagina', admin: false, label: 'Abrir página oficial',
    description: `Windows Update no ofrece una BIOS para ${model}, y esta marca no permite instalarla desde otro programa. Abrir ${vendor ? vendor.name : 'la búsqueda del soporte oficial'} para descargar la de tu modelo exacto. ${current}.` + care,
    command: 'Start-Process ' + ps(page) + "; 'Se abrió la página oficial.'"
  };
}
module.exports = { READ_SCRIPT, plan, VENDORS };
