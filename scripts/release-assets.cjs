// Prepara los archivos que acompañan al instalador en una Release de GitHub:
//   dist/latest.json             manifiesto que consulta el botón Actualizar
//   dist/<instalador>.sha256     suma de respaldo
//   dist/LumaCast-Instalador.exe copia con nombre fijo: el botón Descargar del README apunta a
//                                releases/latest/download/LumaCast-Instalador.exe (siempre la última)
//   dist/release-notes.md        página de la Release: botón grande de descarga, novedades tomadas
//                                de «Cambios de esta entrega» del README y pasos de instalación
// Uso: node scripts/release-assets.cjs                       (después de npm run dist)
//      node scripts/release-assets.cjs [--ref <commit>]          (--ref: commit del botón docs/descargar.svg)
//      node scripts/release-assets.cjs --notes-only --assets <json de GitHub> [--ref <commit>]
//                                                             (solo las notas, para una Release ya publicada)
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const REPO = 'https://github.com/josemedina1/Lumacast';
const FIXED = 'LumaCast-Instalador.exe';

// Tamaño como lo muestra GitHub: «97 Bytes», «1.16 KB», «111 MB».
const humanSize = bytes => !bytes ? '' : bytes < 1024 ? bytes + ' Bytes' : bytes < 1048576 ? (bytes / 1024).toFixed(2) + ' KB' : Math.round(bytes / 1048576) + ' MB';
// Orden, ícono y descripción de cada archivo en la tabla: primero el instalador recomendado.
function describe(name, version) {
  if (name === FIXED) return { order: 0, icon: 'icono-instalador.svg', note: 'El instalador para tu PC.', main: true };
  if (name === `LumaCast-${version}-Instalador.exe`) return { order: 1, icon: 'icono-instalador.svg', note: 'El mismo instalador, con la versión en el nombre.' };
  if (name.endsWith('.sha256')) return { order: 2, icon: 'icono-verificar.svg', note: 'Suma para verificar la descarga.' };
  if (name === 'latest.json') return { order: 3, icon: 'icono-datos.svg', note: 'Lo usa LumaCast para actualizarse solo.' };
  return { order: 4, icon: 'icono-datos.svg', note: '' };
}

// Notas de la Release en Markdown de GitHub: solo HTML permitido, sin estilos propios. Los botones
// son imágenes SVG de docs/ del mismo commit de la versión (ref), para que no cambien después.
// assets: [{ name, size, sha256 }] (los archivos de la Release, como los lista GitHub).
function releaseNotes({ version, assets = [], section, ref = 'main' }) {
  const image = file => `https://raw.githubusercontent.com/josemedina1/Lumacast/${ref}/docs/${file}`;
  const url = name => `${REPO}/releases/download/v${version}/${name}`;
  const installer = assets.find(asset => asset.name === FIXED);
  const rows = assets.map(asset => ({ ...asset, ...describe(asset.name, version), href: url(asset.name) })).sort((x, y) => x.order - y.order || x.name.localeCompare(y.name));
  for (const type of ['zip', 'tar.gz']) rows.push({ name: `Source code (${type})`, href: `${REPO}/archive/refs/tags/v${version}.${type}`, icon: 'icono-codigo.svg', note: 'Código fuente de esta versión.' });
  // nowrap y &nbsp;: que ni el nombre ni el tamaño se corten en dos líneas.
  const table = [
    '<table>',
    '  <tr><th></th><th align="left">Archivo</th><th align="center">Tamaño</th><th align="center">SHA-256</th><th></th></tr>',
    ...rows.map(row => [
      '  <tr>',
      `    <td align="center"><img alt="" src="${image(row.icon)}" width="40" height="40"></td>`,
      `    <td nowrap><a href="${row.href}"><b>${row.name}</b></a>${row.main ? `&nbsp; <img alt="Recomendado" src="${image('recomendado.svg')}" height="18" align="absmiddle">` : ''}<br><sub>${row.note}</sub></td>`,
      `    <td align="center" nowrap>${humanSize(row.size).replace(' ', '&nbsp;') || '—'}</td>`,
      `    <td align="center" nowrap>${row.sha256 ? '<code>' + row.sha256.toLowerCase().slice(0, 12) + '…</code>' : '—'}</td>`,
      `    <td align="center"><a href="${row.href}"><img alt="Descargar ${row.name}" src="${image(row.main ? 'boton-azul.svg' : 'boton-suave.svg')}" width="132"></a></td>`,
      '  </tr>'
    ].join('\n')),
    '</table>'
  ];
  return [
    '<p align="center">',
    `  <a href="${url(FIXED)}"><img alt="Descargar LumaCast ${version} para Windows" src="${image('descargar.svg')}" width="360"></a>`,
    '</p>',
    '<p align="center">',
    `  <b>LumaCast ${version}</b> · Windows 10 y 11 (64 bits)${installer?.size ? ' · ' + humanSize(installer.size) : ''}<br>`,
    `  <sub>Después se actualiza solo desde LumaCast · <a href="${REPO}/releases/latest/download/${FIXED}">Enlace a la última versión</a> · <a href="${REPO}#readme">Guía de LumaCast</a></sub>`,
    '</p>',
    '',
    '## Descargas',
    '',
    ...table,
    '',
    installer?.sha256 ? `<sub>SHA-256 completo del instalador: <code>${installer.sha256.toLowerCase()}</code></sub>` : '',
    '',
    '---',
    '',
    `## Novedades de LumaCast ${version}`,
    '',
    section,
    '',
    '---',
    '',
    '## Cómo instalar',
    '',
    `1. Presiona **Descargar** (arriba) y abre \`${FIXED}\`.`,
    '2. Si Windows muestra «Windows protegió su PC», elige **Más información → Ejecutar de todas formas** (LumaCast todavía no tiene firma digital).',
    '3. Sigue los pasos del instalador. Desde ahí LumaCast se actualiza solo: Configuración → Buscar actualizaciones.',
    ''
  ].join('\n');
}
function changesSection(readme, version) {
  return /## Cambios de esta entrega\s*\n([\s\S]*?)(?=\n## )/.exec(readme)?.[1].trim() || `LumaCast ${version}`;
}

if (require.main === module) {
  const version = require('../package.json').version;
  const dist = path.join(root, 'dist');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const section = changesSection(readme, version);
  const arg = name => { const index = process.argv.indexOf(name); return index > 0 ? process.argv[index + 1] : ''; };
  fs.mkdirSync(dist, { recursive: true });
  if (process.argv.includes('--notes-only')) {
    // --assets: JSON de GitHub [{ name, size, digest: "sha256:…" }] de la Release ya publicada.
    const listed = JSON.parse(fs.readFileSync(arg('--assets'), 'utf8'));
    const assets = listed.map(asset => ({ name: String(asset.name), size: Number(asset.size) || 0, sha256: /^sha256:[0-9a-f]{64}$/i.test(asset.digest || '') ? asset.digest.slice(7) : '' }));
    fs.writeFileSync(path.join(dist, 'release-notes.md'), releaseNotes({ version, assets, section, ref: arg('--ref') || 'main' }));
    console.log(JSON.stringify({ version, notes: 'dist/release-notes.md' }));
  } else {
    const { verifyInstaller } = require('../src/installer-check');
    const name = `LumaCast-${version}-Instalador.exe`;
    const installer = path.join(dist, name);
    if (!fs.existsSync(installer)) { console.error(`No existe ${installer}. Ejecuta primero npm run dist.`); process.exit(1); }
    const { bytes, sha256 } = verifyInstaller(fs.readFileSync(installer));
    const notes = section.replace(/\*\*/g, '');
    fs.writeFileSync(path.join(dist, 'latest.json'), JSON.stringify({ version, name, size: bytes, sha256: sha256.toLowerCase(), notes }, null, 2) + '\n');
    fs.writeFileSync(path.join(dist, name + '.sha256'), `${sha256.toLowerCase()}  ${name}\n`);
    fs.copyFileSync(installer, path.join(dist, FIXED));
    const crypto = require('node:crypto');
    const assets = ['latest.json', name, name + '.sha256', FIXED].map(file => { const data = fs.readFileSync(path.join(dist, file)); return { name: file, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') }; });
    fs.writeFileSync(path.join(dist, 'release-notes.md'), releaseNotes({ version, assets, section, ref: arg('--ref') || 'main' }));
    console.log(JSON.stringify({ version, name, size: bytes, sha256, files: ['latest.json', name + '.sha256', 'release-notes.md', FIXED] }, null, 2));
  }
}

module.exports = { releaseNotes, changesSection };
