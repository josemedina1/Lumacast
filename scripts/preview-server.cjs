// Vista web de la interfaz de LumaCast para revisar el diseño desde un navegador.
// Sirve src/ y agrega una API simulada (scripts/preview-mock.js) en lugar de la de Electron.
// No forma parte de la app instalada: la transmisión real requiere la app de escritorio.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', 'src');
const mock = path.join(__dirname, 'preview-mock.js');
const port = Number(process.env.PORT) || 5178;
const appVersion = () => JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8')).version;
const { FEATURES } = require('../src/features'), { REPAIRS } = require('../src/repairs');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.ico': 'image/x-icon', '.png': 'image/png', '.svg': 'image/svg+xml' };

http.createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  let file;
  if (url.pathname === '/preview-mock.js') file = mock;
  else {
    file = path.join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep)) { response.statusCode = 403; return response.end(); }
  }
  fs.readFile(file, (error, data) => {
    if (error) { response.statusCode = 404; return response.end('No encontrado'); }
    response.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    response.setHeader('Cache-Control', 'no-store');
    // La versión simulada es la de package.json.
    if (file === mock) data = Buffer.from(data.toString('utf8').replace('__VERSION__', appVersion()).replace('__FEATURES__', () => JSON.stringify(FEATURES)).replace('__REPAIRS__', () => JSON.stringify(REPAIRS)));
    if (path.basename(file) === 'index.html') {
      // La API simulada se carga antes que la interfaz para ocupar el lugar de window.tsg.
      data = Buffer.from(data.toString('utf8').replace('<script src="media-packet.js"></script>', '<script src="preview-mock.js"></script>\n  <script src="media-packet.js"></script>'));
    }
    response.end(data);
  });
}).listen(port, '127.0.0.1', () => console.log(`Vista web de LumaCast en http://localhost:${port}`));
