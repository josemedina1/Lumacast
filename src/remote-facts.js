// Datos del equipo para el panel de TI (solo lectura, sin administrador). Se leen únicamente después de
// que el usuario acepta la conexión y van directo al equipo del técnico, cifrados.
const RUN = 'Software\\Microsoft\\Windows\\CurrentVersion';
// Nombre y correo de las cuentas Microsoft de este usuario (Office, OneDrive y Windows).
const IDENTITY = `$a=@();
Get-ChildItem 'HKCU:\\Software\\Microsoft\\Office\\16.0\\Common\\Identity\\Identities' | ForEach-Object { $v=Get-ItemProperty $_.PSPath; if ($v.EmailAddress) { $a+=@{ email=[string]$v.EmailAddress; name=[string]$v.FriendlyName; from='Office' } } };
Get-ChildItem 'HKCU:\\Software\\Microsoft\\OneDrive\\Accounts' | ForEach-Object { $v=Get-ItemProperty $_.PSPath; if ($v.UserEmail) { $a+=@{ email=[string]$v.UserEmail; name=[string]$v.UserName; from='OneDrive' } } };
Get-ChildItem 'HKCU:\\Software\\Microsoft\\IdentityCRL\\UserExtendedProperties' | ForEach-Object { if ($_.PSChildName -like '*@*') { $a+=@{ email=[string]$_.PSChildName; name=''; from='Windows' } } };
$full=''; try { $full=[string]([adsi]('WinNT://' + $env:USERDOMAIN + '/' + $env:USERNAME + ',user')).FullName } catch {};`;
const identityScript = IDENTITY + `@{ host=$env:COMPUTERNAME; login=$env:USERNAME; full=$full; accounts=@($a) }`;
const factsScript = `$cs=Get-CimInstance Win32_ComputerSystem; $os=Get-CimInstance Win32_OperatingSystem; $cpu=Get-CimInstance Win32_Processor | Select-Object -First 1;
$mods=@(Get-CimInstance Win32_PhysicalMemory); $slots=(Get-CimInstance Win32_PhysicalMemoryArray | Measure-Object MemoryDevices -Sum).Sum;
$sys=(Get-Partition -DriveLetter C).DiskNumber;
$start=@(); foreach ($k in @(@('HKCU:\\${RUN}\\Run','HKCU:\\${RUN}\\Explorer\\StartupApproved\\Run',$true),@('HKLM:\\${RUN}\\Run','HKLM:\\${RUN}\\Explorer\\StartupApproved\\Run',$false),@('HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run','HKLM:\\${RUN}\\Explorer\\StartupApproved\\Run32',$false))) { $item=Get-Item $k[0]; $ap=Get-Item $k[1]; if ($item) { foreach ($n in $item.GetValueNames()) { if ($n) { $on=$true; if ($ap) { $b=$ap.GetValue($n); if ($b -and ($b[0] -band 1)) { $on=$false } }; $start+=@{ name=$n; enabled=$on; mine=$k[2] } } } } };
$plan=[string](powercfg /getactivescheme); $power=if ($plan -match 'a1841308-3541-4fab-bc81-f71556f20b4a') {'saver'} elseif ($plan -match '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c') {'high'} else {'balanced'};
$bat=Get-CimInstance Win32_Battery | Select-Object -First 1;
$ver=(Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion').DisplayVersion;
@{ maker=[string]$cs.Manufacturer; model=[string]$cs.Model; serial=[string](Get-CimInstance Win32_BIOS).SerialNumber; domain=[string]$cs.Domain; os=([string]$os.Caption -replace 'Microsoft ','') + ' ' + $ver; build=[string]$os.BuildNumber; cpuName=([string]$cpu.Name -replace '\\s+',' ').Trim(); cores=$cpu.NumberOfCores; threads=$cpu.NumberOfLogicalProcessors;
ramInstalled=[math]::Round((($mods | Measure-Object Capacity -Sum).Sum)/1MB); ramSlots=$slots; ramModules=@($mods | ForEach-Object { @{ mb=[math]::Round($_.Capacity/1MB); speed=$_.ConfiguredClockSpeed; slot=[string]$_.DeviceLocator } });
gpus=@(Get-CimInstance Win32_VideoController | ForEach-Object { [string]$_.Name });
disks=@(Get-PhysicalDisk | ForEach-Object { @{ name=[string]$_.FriendlyName; media=[string]$_.MediaType; health=[string]$_.HealthStatus; size=[math]::Round($_.Size/1MB); system=([string]$_.DeviceId -eq [string]$sys) } });
volumes=@(Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Fixed' -and $_.Size } | ForEach-Object { @{ letter=[string]$_.DriveLetter; free=[math]::Round($_.SizeRemaining/1MB); size=[math]::Round($_.Size/1MB) } });
startup=@($start); uptimeDays=[math]::Round(((Get-Date)-$os.LastBootUpTime).TotalDays,1); powerPlan=$power; battery=$(if ($bat) { $bat.EstimatedChargeRemaining } else { $null });
pageFiles=@(Get-CimInstance Win32_PageFileUsage | ForEach-Object { [string]$_.Name }); pendingReboot=(Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired');
ip=@(Get-NetIPConfiguration | Where-Object { $_.NetAdapter.Status -eq 'Up' -and $_.IPv4DefaultGateway } | ForEach-Object { [string]$_.IPv4Address.IPAddress });
crashes=@(Get-WinEvent -FilterHashtable @{ LogName='Application'; ProviderName='Application Error'; Id=1000; StartTime=(Get-Date).AddDays(-7) } -MaxEvents 200 | Group-Object { [string]$_.Properties[0].Value } | Sort-Object Count -Descending | Select-Object -First 5 | ForEach-Object { @{ app=$_.Name; count=$_.Count } }) }`;
const arr = value => (Array.isArray(value) ? value : value == null ? [] : [value]);
// La cuenta de trabajo primero (Office u OneDrive); sin cuentas, el nombre de Windows.
function identity(data) {
  const accounts = arr(data?.accounts).filter(item => /@/.test(item?.email || '')), seen = new Set(), emails = [];
  const personal = email => /@(outlook|hotmail|live|gmail|msn)\./i.test(email);
  for (const item of accounts.sort((a, b) => personal(a.email) - personal(b.email))) { const key = item.email.toLowerCase(); if (!seen.has(key)) { seen.add(key); emails.push(item.email); } }
  const name = accounts.find(item => item.name && item.email === emails[0])?.name || accounts.find(item => item.name)?.name || data?.full || data?.login || '';
  return { host: String(data?.host || ''), login: String(data?.login || ''), name: String(name).slice(0, 80), email: emails[0] || '', emails: emails.slice(0, 5) };
}
module.exports = { identityScript, factsScript, identity };
