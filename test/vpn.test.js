'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const vpn = require('../src/vpn');

const PIN = 'pin-sha256:' + 'A'.repeat(43) + '=';

test('la conexión de Soporte TI se valida y limpia lo pegado desde FortiClient', () => {
  assert.deepEqual(vpn.normalizeConfig({ name: ' TSG  central ', server: '\u202a vpn.empresa.cl\u202c', port: ' 10443 ', pin: PIN }), { name: 'TSG central', server: 'vpn.empresa.cl', port: 10443, pin: PIN });
  assert.equal(vpn.normalizeConfig({ server: 'https://10.0.0.1:443/remote/login', pin: PIN }).server, '10.0.0.1');
  assert.equal(vpn.normalizeConfig({ server: '10.0.0.1', pin: PIN }).port, 443);
  assert.throws(() => vpn.normalizeConfig({ server: '10.0.0.1' }), /huella/);
  assert.equal(vpn.normalizeConfig({ server: '10.0.0.1' }, { requirePin: false }).pin, '');
  assert.throws(() => vpn.normalizeConfig({ server: 'a;calc', pin: PIN }), /Servidor/);
  assert.throws(() => vpn.normalizeConfig({ server: 'vpn', port: 70000, pin: PIN }), /Puerto/);
  assert.throws(() => vpn.normalizeConfig({ name: "a'b", server: 'vpn', pin: PIN }), /Nombre/);
});

test('la conexión se guarda en el equipo sin usuarios ni contraseñas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-vpn-'));
  const store = new vpn.VpnConfigStore(path.join(dir, 'vpn.json'));
  assert.equal(store.get().configured, false);
  store.save({ name: 'Empresa', server: 'vpn.empresa.cl', port: 10443, pin: PIN, username: 'x', password: 'y' });
  assert.deepEqual(JSON.parse(fs.readFileSync(store.file, 'utf8')), { name: 'Empresa', server: 'vpn.empresa.cl', port: 10443, pin: PIN });
  assert.equal(store.get().configured, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FortiClient recibe la conexión sin advertencia de certificado, con valores escapados', () => {
  const script = vpn.tunnelScript({ name: 'TSG Quilicura', server: 'vpn.empresa.cl', port: 10443, pin: PIN });
  assert.ok(script.includes("'HKLM:\\SOFTWARE\\Fortinet\\FortiClient\\Sslvpn\\Tunnels\\TSG Quilicura'"));
  assert.ok(script.includes("-Name Server -Value 'vpn.empresa.cl:10443'"));
  assert.ok(script.includes("-Name ServerCert -Value '0'"));
  assert.ok(!script.includes('FCConfig'));
  const full = vpn.tunnelScript({ name: 'TSG', server: 'vpn.empresa.cl', pin: PIN }, { fcconfig: 'C:\\Program Files\\Fortinet\\FortiClient\\FCConfig.exe' });
  assert.ok(full.includes("$fc='C:\\Program Files\\Fortinet\\FortiClient\\FCConfig.exe'"));
  assert.ok(full.includes('<warn_invalid_server_certificate>0</warn_invalid_server_certificate>'));
  assert.ok(full.includes("'-o','import'"));
  assert.throws(() => vpn.tunnelScript({ name: "x'; Remove-Item C:\\", server: 'vpn', pin: PIN }), /Nombre/);
});

const fakeTls = pubkey => (options, onConnect) => {
  const socket = new EventEmitter();
  Object.assign(socket, { options, setTimeout() {}, end() {}, destroy() {}, getPeerCertificate: () => ({ pubkey, subject: { CN: 'FGT' }, issuer: { CN: 'fortinet-subca' }, valid_to: 'Jan 1 2056' }) });
  setImmediate(onConnect);
  return socket;
};

test('la huella del certificado y la revisión antes de conectar', async () => {
  const pubkey = Buffer.from('clave-publica-del-firewall');
  const pin = 'pin-sha256:' + require('node:crypto').createHash('sha256').update(pubkey).digest('base64');
  const read = await vpn.fetchPin({ server: 'vpn.empresa.cl', port: 10443 }, { connect: fakeTls(pubkey) });
  assert.equal(read.pin, pin);
  assert.equal(read.subject, 'FGT');
  const config = { name: 'Empresa', server: 'vpn.empresa.cl', port: 10443, pin };
  assert.equal((await vpn.verifyServer(config, { connect: fakeTls(pubkey) })).pin, pin);
  await assert.rejects(vpn.verifyServer(config, { connect: fakeTls(Buffer.from('otro-certificado')) }), error => error.code === 'cert' && /no es el que confirmó/.test(error.message));
});

test('el estado de la VPN se lee del adaptador de FortiClient', () => {
  const interfaces = { 'Ethernet 3': [{ family: 'IPv6', address: 'fe80::1', internal: false }, { family: 'IPv4', address: '10.212.134.100', internal: false }], 'Wi-Fi': [{ family: 'IPv4', address: '192.168.1.84', internal: false }] };
  assert.deepEqual(vpn.adapterState(interfaces, 'Ethernet 3'), { connected: true, ip: '10.212.134.100' });
  assert.deepEqual(vpn.adapterState({}, 'Ethernet 3'), { connected: false, ip: '' });
  assert.deepEqual(vpn.adapterState({ 'Ethernet 3': [{ family: 'IPv4', address: '169.254.10.2', internal: false }] }, 'Ethernet 3'), { connected: false, ip: '' });
  assert.deepEqual(vpn.adapterState(interfaces, ''), { connected: false, ip: '' });
});

test('permiso de administrador: script codificado y cancelación clara', async () => {
  let call;
  await vpn.runElevated("Write-Output 'hola'", { exec: (file, args, options, callback) => { call = { file, args, options }; callback(null); } });
  assert.ok(call.file.toLowerCase().endsWith('powershell.exe'));
  assert.equal(call.options.windowsHide, true);
  const encoded = /'-EncodedCommand','([^']+)'/.exec(call.args.at(-1))[1];
  assert.equal(Buffer.from(encoded, 'base64').toString('utf16le'), "Write-Output 'hola'");
  await assert.rejects(vpn.runElevated('x', { exec: (f, a, o, cb) => cb(new Error('The operation was canceled by the user')) }), /canceló/);
  assert.equal(vpn.compareVersions('7.4.3.6002', '7.4.6'), -1);
});

test('conexión directa con FortiClient 7.4.6+: argumentos, estado y versión', () => {
  assert.equal(vpn.cliSupported('7.4.3.6002'), false);
  assert.equal(vpn.cliSupported('7.4.6.1658'), true);
  assert.deepEqual(vpn.cliArgs('connect', 'TSG Quilicura', { username: 'jperez', password: 'a "b" & c' }), ['--cli', '--connect', '--tunnel', 'TSG Quilicura', '--username', 'jperez', '--password', 'a "b" & c']);
  assert.deepEqual(vpn.cliArgs('disconnect', 'TSG Quilicura'), ['--cli', '--disconnect', '--tunnel', 'TSG Quilicura']);
  assert.throws(() => vpn.cliArgs('connect', 'TSG', { username: 'x', password: '' }), /contraseña/);
  assert.throws(() => vpn.cliArgs('borrar', 'TSG'), /no válida/);
  assert.equal(vpn.parseCliStatus('SSL:\r\nmachine :: Disconnected\r\nTSG Quilicura :: Connected', 'TSG Quilicura'), 'connected');
  assert.equal(vpn.parseCliStatus('TSG Quilicura :: Connecting', 'tsg quilicura'), 'connecting');
  assert.equal(vpn.parseCliStatus('', 'TSG'), '');
  assert.equal(vpn.looksLikeAuthError('Error: Credential or SSLVPN configuration is wrong'), true);
  assert.equal(vpn.looksLikeAuthError('Connected'), false);
});

test('las credenciales se guardan cifradas y se pueden olvidar', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-vpn-'));
  const cipher = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from([...Buffer.from(text)].map(b => b ^ 0x5a)), decryptString: buffer => Buffer.from([...buffer].map(b => b ^ 0x5a)).toString() };
  const store = new vpn.CredentialStore({ file: path.join(dir, 'vpn-credentials.bin'), crypto: cipher });
  assert.equal(store.get(), null);
  store.save({ username: ' jperez ', password: 'Secreta1' });
  assert.equal(fs.readFileSync(store.file).includes('Secreta1'), false);
  assert.deepEqual(store.get(), { username: 'jperez', password: 'Secreta1' });
  assert.equal(store.username(), 'jperez');
  store.clear();
  assert.equal(store.get(), null);
  assert.throws(() => new vpn.CredentialStore({ file: store.file, crypto: { ...cipher, isEncryptionAvailable: () => false } }).save({ username: 'a', password: 'b' }), /cifrar/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('runCli devuelve código y texto sin lanzar', async () => {
  const ok = await vpn.runCli('FortiVPN.exe', ['--cli', '--status'], { exec: (f, a, o, cb) => { assert.equal(o.windowsHide, true); cb(null, 'TSG :: Connected', ''); } });
  assert.deepEqual(ok, { code: 0, timedOut: false, output: 'TSG :: Connected' });
  const bad = await vpn.runCli('FortiVPN.exe', [], { exec: (f, a, o, cb) => cb(Object.assign(new Error('x'), { code: 3 }), '', 'Credential error') });
  assert.equal(bad.code, 3); assert.equal(bad.output, 'Credential error');
});

// Opción 2: el script recibe usuario y contraseña por la entrada estándar, nunca como argumento.
function fakeChild(lines) {
  const { EventEmitter } = require('node:events');
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
  child.stdin = new EventEmitter(); child.kill = () => {};
  child.stdin.end = data => { child.written = data; setImmediate(() => { for (const line of lines) child.stdout.emit('data', line); child.emit('close', 0); }); };
  return child;
}
test('runFortiAuto pasa las credenciales por la entrada estándar y reporta los pasos', async () => {
  let args, child; const steps = [];
  const result = await vpn.runFortiAuto('connect', {
    script: 'C:\\x\\forticlient-auto.ps1', exe: 'C:\\F\\FortiClient.exe', tunnel: 'Empresa', credentials: { username: 'ana', password: 'secreta' }, onStep: step => steps.push(step),
    spawnProcess: (file, list, options) => { args = list; assert.equal(options.windowsHide, true); child = fakeChild(['{"step":"Abriendo"}\n{"step":"Conec', 'tando"}\nbasura\n{"ok":true,"ip":"10.0.0.5"}\n']); return child; }
  });
  assert.deepEqual(result, { ok: true, ip: '10.0.0.5' });
  assert.deepEqual(steps, ['Abriendo', 'Conectando']);
  assert.ok(!args.join(' ').includes('secreta'), 'La contraseña no va en la línea de comandos');
  assert.deepEqual(JSON.parse(child.written), { username: 'ana', password: 'secreta' });
  assert.deepEqual(args.slice(-6), ['-Mode', 'connect', '-Exe', 'C:\\F\\FortiClient.exe', '-Tunnel', 'Empresa']);
});
test('runFortiAuto: sin respuesta del script es un error; acción no válida se rechaza', async () => {
  const result = await vpn.runFortiAuto('disconnect', { script: 's', exe: 'e', spawnProcess: () => fakeChild([]) });
  assert.equal(result.ok, false); assert.equal(result.code, 'timeout');
  assert.throws(() => vpn.runFortiAuto('borrar', { script: 's', exe: 'e' }));
  assert.throws(() => vpn.runFortiAuto('connect', { script: 's', exe: 'e', credentials: { username: '', password: '' } }));
});
test('El script de la opción 2 lee las credenciales de la entrada estándar', () => {
  const script = fs.readFileSync(path.join(__dirname, '..', 'src', 'native', 'forticlient-auto.ps1'), 'utf8');
  assert.ok(script.charCodeAt(0) === 0xfeff, 'UTF-8 con BOM (acentos en PowerShell 5.1)');
  assert.match(script, /\[Console\]::In\.ReadToEnd\(\)/);
  assert.doesNotMatch(script, /param\([^)]*[Pp]assword/);
  // FortiClient se abre desde su carpeta: si no, no carga sus módulos y muestra «Cannot read properties of null (reading 'TraceLog')».
  assert.match(script, /Start-Process -FilePath \$Exe -WorkingDirectory \(Split-Path -Parent \$Exe\)/);
  // La contraseña se teclea (FortiClient no acepta que se cambie su valor de otra forma).
  assert.match(script, /Set-Password \$h \$pass/);
  // Oculta del todo (sin botón en la barra de tareas) y lee el resultado del registro de FortiClient.
  assert.match(script, /ShowWindow\(\$h, 0\)/);
  assert.match(script, /DoConnect\\\(\\\): bRC=0, ErrorCode=/);
  assert.match(script, /-7105 \{ return @\{ text = 'El firewall rechazó el usuario o la contraseña.'; code = 'auth' \} \}/);
  assert.match(script, /forticlient-ui\.cs/);
  const ui = fs.readFileSync(path.join(__dirname, '..', 'src', 'native', 'forticlient-ui.cs'), 'utf8');
  assert.match(ui, /public static void Type\(/);
  // La ventana se cubre antes de abrir FortiClient y siempre se devuelve a su estado normal al terminar.
  assert.ok(script.indexOf('[FortiUi]::Veil()') > 0 && script.indexOf('[FortiUi]::Veil()') < script.indexOf('Start-Process -FilePath $Exe'));
  assert.equal(script.split('[FortiUi]::Unveil()').length - 1, 3);
  assert.doesNotMatch(ui, /\bShowWindow\(/, 'nada en el velo espera a FortiClient: ShowWindowAsync');
});
test('ServiceClient y el servicio LumaCast VPN comparten el nombre de la tubería', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'native', 'vpn-service', 'LumaCastVpnService.cs'), 'utf8');
  assert.equal(vpn.PIPE, '\\\\.\\pipe\\LumaCastVPN');
  assert.match(source, /"LumaCastVPN"/);
  assert.match(source, new RegExp('Version = "' + vpn.SERVICE_VERSION.replace(/\./g, '\\.') + '"'));
});
// Desconectar manda Ctrl+C a OpenConnect: antes, a veces cerraba también al servicio o tardaba 10 s.
const SERVICE_EXE = path.join(__dirname, '..', 'vendor', 'vpn-service', 'LumaCastVpnService.exe');
test('el servicio VPN sigue vivo y desconecta rápido, una y otra vez', { skip: !fs.existsSync(SERVICE_EXE) && 'servicio sin compilar', timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lumacast-vpn-')), pipe = 'LumaCastVPNtest' + process.pid, wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  fs.writeFileSync(path.join(dir, 'oc.js'), "process.stdin.resume();process.stdin.on('end',()=>{console.log('Configured as 10.9.9.9');setInterval(()=>{},1000)});process.on('SIGINT',()=>process.exit(0));");
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ name: 'Empresa', server: 'vpn.prueba.test', port: 443, pin: PIN }));
  const service = require('node:child_process').spawn(SERVICE_EXE, ['--console', '--pipe', pipe, '--config', path.join(dir, 'config.json'), '--openconnect', process.execPath, path.join(dir, 'oc.js')], { windowsHide: true });
  service.stdin.on('error', () => {});
  const client = new vpn.ServiceClient({ pipe: '\\\\.\\pipe\\' + pipe, retry: 100 }).start();
  const until = async state => { const start = Date.now(); while (client.status?.state !== state) { if (Date.now() - start > 8000) throw new Error('no llegó a ' + state); await wait(20); } return Date.now() - start; };
  try {
    await until('idle');
    for (let i = 0; i < 12; i++) { client.connect({ username: 'ana', password: 'x' }); await until('connected'); client.disconnect(); await until('idle'); if (i % 3 === 0) await wait(300); }
    await wait(500);
    assert.equal(service.exitCode, null, 'el servicio sigue vivo');
  } finally { client.stop(); service.stdin.end('\n'); await wait(300); service.kill(); await wait(100); fs.rmSync(dir, { recursive: true, force: true }); }
});
// En PowerShell $config y $Config son la misma variable: asignar una con otro uso borra el parámetro
// (así se perdía la conexión al guardar en el servicio LumaCast VPN).
test('Los scripts VPN no reutilizan el nombre de un parámetro para otra variable', () => {
  for (const file of ['vpn-service-setup.ps1', 'forticlient-auto.ps1', 'forticlient-setup.ps1']) {
    const script = fs.readFileSync(path.join(__dirname, '..', 'src', 'native', file), 'utf8');
    const params = [...(script.match(/param\(([\s\S]*?)\n\)/)?.[1] || '').matchAll(/\$(\w+)/g)].map(match => match[1].toLowerCase());
    for (const name of params) {
      const top = script.split(/\r?\n/).filter(line => /^\s*\$(\w+)\s*=/.test(line) && line.trim().slice(1).split(/\s*=/)[0].toLowerCase() === name);
      assert.deepEqual(top, [], file + ': el parámetro $' + name + ' se sobrescribe');
    }
    assert.match(script, /\[Console\]::OutputEncoding = New-Object Text\.UTF8Encoding/, file + ': salida en UTF-8 (acentos)');
  }
});

test('bytes de la VPN: busca el adaptador por su IP y no acepta texto que no sea una IP', async () => {
  const { adapterTraffic } = require('../src/vpn.js');
  let command = '';
  const exec = (file, args, options, done) => { command = args[args.length - 1]; done(null, '734003 6512\r\n'); };
  assert.deepEqual(await adapterTraffic('forticlient', { ip: '10.212.134.102', exec }), { received: 734003, sent: 6512 });
  assert.match(command, /\$ip = '10\.212\.134\.102'/);
  assert.match(command, /GetIPStatistics\(\)/, 'Lee los bytes con .NET (incluye el adaptador virtual de FortiClient)');
  await adapterTraffic('forticlient', { ip: "1'; Remove-Item x", exec });
  assert.match(command, /\$ip = ''/, 'Una IP no válida no llega al comando');
  assert.equal(await adapterTraffic('forticlient', { exec: (f, a, o, done) => done(null, '') }), null);
});
