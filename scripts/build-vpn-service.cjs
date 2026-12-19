// Compila los servicios de LumaCast con el compilador de C# incluido en Windows (.NET Framework 4):
// - «LumaCast VPN»: vendor/vpn-service/LumaCastVpnService.exe (junto a vendor/openconnect).
// - «LumaCast Actualizaciones»: vendor/updates-service/LumaCastUpdatesService.exe.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const services = [
  { source: 'native/vpn-service/LumaCastVpnService.cs', output: 'vendor/vpn-service/LumaCastVpnService.exe', refs: ['System.ServiceProcess.dll', 'System.Web.Extensions.dll', 'System.Core.dll'] },
  { source: 'native/updates-service/LumaCastUpdatesService.cs', output: 'vendor/updates-service/LumaCastUpdatesService.exe', extra: ['native/updates-service/Repairs.cs', 'native/updates-service/Drivers.cs', 'native/updates-service/AiActions.cs'], refs: ['System.ServiceProcess.dll', 'System.Web.Extensions.dll', 'System.Core.dll', 'Microsoft.CSharp.dll', 'System.Management.dll'] }
];

if (process.platform !== 'win32') { console.log('build-vpn-service: solo en Windows, se omite.'); process.exit(0); }
if (!fs.existsSync(csc)) throw new Error('No se encontró csc.exe de .NET Framework 4: ' + csc);
for (const service of services) {
  const sources = [service.source, ...(service.extra || [])].map(file => path.join(root, file)), source = sources[0], output = path.join(root, service.output);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  if (fs.existsSync(output) && sources.every(file => fs.statSync(output).mtimeMs >= fs.statSync(file).mtimeMs) && !process.argv.includes('--force')) {
    console.log('build-vpn-service: ' + service.output + ' al día.');
    continue;
  }
  execFileSync(csc, ['/nologo', '/target:exe', '/platform:anycpu', '/optimize+', '/codepage:65001', ...service.refs.map(ref => '/reference:' + ref), '/out:' + output, ...sources], { stdio: 'inherit' });
  console.log('build-vpn-service: ' + service.output);
}
