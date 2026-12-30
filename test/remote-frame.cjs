// La Conexión remota vive en un marco de la ventana principal: se maneja como si fuera una página.
module.exports = async page => {
  await page.click('#home-remote'); await page.waitForSelector('#remote:visible'); const end = Date.now() + 15000; let frame;
  while (!(frame = page.frames().find(item => item.url().endsWith('/remote-view.html')))) { if (Date.now() > end) throw new Error('No se abrió la conexión remota'); await new Promise(resolve => setTimeout(resolve, 50)); }
  await frame.waitForFunction(() => typeof state !== 'undefined' && !!state);
  return new Proxy(frame, { get(target, key) { const owner = ['screenshot', 'mouse', 'keyboard', 'on', 'setDefaultTimeout'].includes(key) ? page : target, value = owner[key]; return typeof value === 'function' ? value.bind(owner) : value; } });
};
