// Compila el servicio «LumaCast VPN» con el compilador de C# incluido en Windows (.NET Framework 4).
// Resultado: vendor/vpn-service/LumaCastVpnService.exe (se empaqueta junto a vendor/openconnect).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const source = path.join(root, 'native', 'vpn-service', 'LumaCastVpnService.cs');
const outDir = path.join(root, 'vendor', 'vpn-service');
const output = path.join(outDir, 'LumaCastVpnService.exe');
const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

if (process.platform !== 'win32') { console.log('build-vpn-service: solo en Windows, se omite.'); process.exit(0); }
if (!fs.existsSync(csc)) throw new Error('No se encontró csc.exe de .NET Framework 4: ' + csc);
fs.mkdirSync(outDir, { recursive: true });
if (fs.existsSync(output) && fs.statSync(output).mtimeMs >= fs.statSync(source).mtimeMs && !process.argv.includes('--force')) {
  console.log('build-vpn-service: al día.');
  process.exit(0);
}
execFileSync(csc, [
  '/nologo', '/target:exe', '/platform:anycpu', '/optimize+', '/codepage:65001',
  '/reference:System.ServiceProcess.dll', '/reference:System.Web.Extensions.dll', '/reference:System.Core.dll',
  '/out:' + output, source
], { stdio: 'inherit' });
console.log('build-vpn-service: ' + path.relative(root, output));
