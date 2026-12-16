const fs = require('node:fs');
const path = require('node:path');

const { verifyInstaller } = require('../src/installer-check');
if (require.main === module) {
  const version = require('../package.json').version;
  const filename = process.argv[2] || path.resolve(__dirname, '..', 'dist', `LumaCast-${version}-Instalador.exe`);
  try { console.log(JSON.stringify({ file: filename, ...verifyInstaller(fs.readFileSync(filename)) }, null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { verifyInstaller };
