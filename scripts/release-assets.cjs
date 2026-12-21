// Prepara los archivos que acompañan al instalador en una Release de GitHub:
//   dist/latest.json            manifiesto que consulta el botón Actualizar
//   dist/<instalador>.sha256    suma de respaldo
//   dist/release-notes.md       notas tomadas de «Cambios de esta entrega» del README
//   dist/LumaCast-Instalador.exe copia con nombre fijo: el botón Descargar del README apunta a
//                               releases/latest/download/LumaCast-Instalador.exe (siempre la última)
// Uso: node scripts/release-assets.cjs   (después de npm run dist)
const fs = require('node:fs');
const path = require('node:path');
const { verifyInstaller } = require('../src/installer-check');

const root = path.resolve(__dirname, '..');
const version = require('../package.json').version;
const name = `LumaCast-${version}-Instalador.exe`;
const dist = path.join(root, 'dist');
const installer = path.join(dist, name);
if (!fs.existsSync(installer)) { console.error(`No existe ${installer}. Ejecuta primero npm run dist.`); process.exit(1); }

const { bytes, sha256 } = verifyInstaller(fs.readFileSync(installer));
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const section = /## Cambios de esta entrega\s*\n([\s\S]*?)(?=\n## )/.exec(readme)?.[1].trim() || `LumaCast ${version}`;
const notes = section.replace(/\*\*/g, '');

fs.writeFileSync(path.join(dist, 'latest.json'), JSON.stringify({ version, name, size: bytes, sha256: sha256.toLowerCase(), notes }, null, 2) + '\n');
fs.writeFileSync(path.join(dist, name + '.sha256'), `${sha256.toLowerCase()}  ${name}\n`);
fs.copyFileSync(installer, path.join(dist, 'LumaCast-Instalador.exe'));
fs.writeFileSync(path.join(dist, 'release-notes.md'), `${section}\n\nInstalación: desde LumaCast 0.14.0 o superior, menú Configuración > Buscar actualizaciones (se instala sola). Equipos nuevos: ejecutar ${name}.\n`);
console.log(JSON.stringify({ version, name, size: bytes, sha256, files: ['latest.json', name + '.sha256', 'release-notes.md', 'LumaCast-Instalador.exe'] }, null, 2));
