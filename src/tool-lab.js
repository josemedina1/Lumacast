// Herramientas en desarrollo: catálogo y pantallas de vista previa (todavía sin funcionar).
// Cada herramienta muestra qué hará, sus controles deshabilitados y lo que falta decidir para activarla.
(() => {
  const ICONS = {
    folders: '<path d="M3 7.5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M8 13h8M12 19v2.5M8 21.5h8"/>',
    internet: '<path d="M4.5 16a8 8 0 1 1 15 0"/><path d="M12 16l4-5"/><circle cx="12" cy="16" r="1.4" fill="currentColor"/><path d="M7 20h10"/>',
    printer: '<path d="M7 9V3.5h10V9"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v6.5H7z"/><path d="M17.5 12h.01"/>',
    onedrive: '<path d="M7 18.5h11a3.5 3.5 0 0 0 .6-6.95A5.5 5.5 0 0 0 8.2 9.6 4.5 4.5 0 0 0 7 18.5z"/><path d="M14.5 13.2a2.5 2.5 0 1 1-.7-1.9M14.6 10.6v1.9h-1.9"/>',
    capture: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M8.5 15.5l3-3 2 2 2.5-3"/>',
    search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/><path d="M8 9h5M8 12h3"/>',
    ai: '<path d="M12 3l1.8 4.6L18.5 9l-4.7 1.6L12 15l-1.8-4.4L5.5 9l4.7-1.4z"/><path d="M18 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z"/><path d="M5.5 15.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/>',
    remote: '<path d="M3 5.5A1.5 1.5 0 0 1 4.5 4h9A1.5 1.5 0 0 1 15 5.5V12a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 12z"/><path d="M7 17h4M9 13.5V17"/><rect x="13" y="10" width="8" height="10" rx="1.5"/><path d="M16.2 17.5h1.6"/><path d="M16.5 3.5l2 2-2 2"/><path d="M18.5 5.5h-3"/>',
    lab: '<path d="M9 3h6M10 3v6.2L4.8 18a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9.2V3"/><path d="M7.4 15h9.2"/>'
  };
  const tools = [
    {
      id: 'remote', icon: 'remote', name: 'Conexión remota', tagline: 'Ve y controla otro equipo, como AnyDesk o RustDesk.', level: 'Alta',
      action: 'Conectar a un equipo',
      preview: { title: 'Este equipo', rows: [['Tu ID', '— — —'], ['Contraseña temporal', '••••••'], ['Estado', 'Sin servicio']] },
      features: [
        ['ID y contraseña temporal', 'Cada equipo tiene un ID; la otra persona lo ingresa para conectarse.'],
        ['Control remoto', 'Ver la pantalla del otro equipo y usar su mouse y teclado.'],
        ['Aceptar o rechazar', 'El usuario siempre ve quién se conecta y puede cortar la sesión.'],
        ['Transferir archivos', 'Enviar y recibir archivos durante la sesión.'],
        ['Soporte TI', 'Lista de equipos de la empresa para dar soporte más rápido.']
      ],
      decisions: ['Servidor propio de la empresa (como RustDesk) o servicio externo.', 'Quién puede conectarse a qué equipos.', 'Puertos abiertos en el firewall para el servidor.'],
      settings: ['Servidor de conexión de la empresa', 'Pedir aceptación al conectarse', 'Equipos de Soporte TI permitidos'],
      help: 'Para dar o recibir soporte: ve y controla otro equipo con su ID y una contraseña temporal, como AnyDesk o RustDesk.'
    },
    {
      id: 'folders', icon: 'folders', name: 'Carpetas de red', tagline: 'Conecta y reconecta las carpetas de la empresa en un clic.', level: 'Fácil', critical: true,
      action: 'Reconectar todas',
      preview: { title: 'Carpetas configuradas', rows: [['Carpeta 1', 'Sin configurar'], ['Carpeta 2', 'Sin configurar']] },
      features: [
        ['Un clic por carpeta', 'Desconecta y vuelve a conectar cada carpeta cuando deja de responder.'],
        ['Reconectar todas', 'Recupera todas las carpetas de una vez al volver a la oficina o después de la VPN.'],
        ['Estado de cada carpeta', 'Muestra si está conectada, lenta o sin acceso.'],
        ['Solo las de TI', 'Trabaja únicamente con las carpetas que Soporte TI configuró en LumaCast.']
      ],
      decisions: ['Rutas de red y letra de cada carpeta.', 'Usuario de cada carpeta; la contraseña se guarda cifrada en el equipo.', 'Windows no permite dos usuarios distintos para el mismo servidor a la vez.'],
      settings: ['Ruta de red (\\\\servidor\\carpeta) y letra de unidad', 'Usuario y contraseña de cada carpeta', 'Reconectar al iniciar Windows'],
      help: 'Reconecta las carpetas de red que Soporte TI configuró en LumaCast, sin escribir rutas ni contraseñas.'
    },
    {
      id: 'printers', icon: 'printer', name: 'Reparador de impresoras', tagline: 'Revisa y repara las impresoras de la oficina.', level: 'Media',
      action: 'Revisar impresoras',
      panels: ['1er piso', 'Finanzas'],
      features: [
        ['Prueba la conexión', 'Comprueba que la impresora responde en la red.'],
        ['Cola de impresión', 'Revisa los trabajos de las dos impresoras a la vez y limpia los atascados.'],
        ['Página de prueba', 'Imprime una página de prueba con un clic.'],
        ['Controladores', 'Reinstala el controlador si hace falta.']
      ],
      decisions: ['IP y modelo de las impresoras de 1er piso y Finanzas.', 'Controlador aprobado de cada modelo.', 'Reiniciar la cola y reinstalar controladores pide permiso de administrador.'],
      settings: ['Nombre, IP y modelo de cada impresora', 'Controlador de cada modelo'],
      help: 'Paneles para las impresoras de 1er piso y Finanzas: prueba la conexión, revisa la cola e imprime una página de prueba.'
    },
    {
      id: 'onedrive', icon: 'onedrive', name: 'OneDrive y autoguardado', tagline: 'Reinicia OneDrive y revisa por qué un archivo no se guarda solo.', level: 'Fácil', live: true,
      action: 'Reiniciar OneDrive',
      preview: { title: 'Estado', rows: [['OneDrive', 'Revisando…'], ['Cuenta', '—'], ['Carpeta', '—']] },
      features: [
        ['Reinicio en un clic', 'Usa el comando de reinicio de la ayuda de Microsoft cuando OneDrive no sincroniza o no inicia.'],
        ['Por qué no hay autoguardado', 'Revisa si el archivo está fuera de OneDrive, en un formato antiguo o si Office no tiene la cuenta del trabajo.'],
        ['Reanudar sincronización', 'Detecta la sincronización en pausa y la reanuda.'],
        ['Ayuda con Copilot', 'Abre Copilot con la consulta ya preparada.']
      ],
      decisions: ['Después del reinicio OneDrive vuelve a revisar todo y puede tardar.', 'Copilot requiere licencias de Microsoft 365.'],
      settings: ['Mostrar el aviso antes de reiniciar', 'Abrir Copilot en el navegador o en la app'],
      help: 'Reinicia OneDrive con el comando oficial de Microsoft y revisa por qué un archivo no tiene autoguardado.'
    },
    {
      id: 'capture', icon: 'capture', name: 'Captura de pantalla', tagline: 'Captura, destaca y comparte lo que ves.', level: 'Fácil',
      action: 'Nueva captura',
      preview: { title: 'Se guarda en', rows: [['Carpeta', 'Imágenes\\Capturas-LumaCast']] },
      features: [
        ['Zona, ventana o pantalla', 'Elige qué capturar.'],
        ['Dibuja encima', 'Flechas, recuadros, marcador y texto para destacar el contenido.'],
        ['Copiar', 'Al portapapeles para pegar en un correo o chat.'],
        ['Guardar', 'En Imágenes\\Capturas-LumaCast, con fecha y hora.']
      ],
      decisions: ['Atajo de teclado para capturar.'],
      settings: ['Carpeta de las capturas', 'Atajo de teclado', 'Copiar al portapapeles al capturar'],
      help: 'Captura la pantalla, dibuja encima para destacar y cópiala o guárdala en Imágenes\\Capturas-LumaCast.'
    },
    {
      id: 'search', icon: 'search', name: 'Buscador de archivos en red', tagline: 'Encuentra dónde está un archivo en las carpetas de la empresa.', level: 'Alta',
      action: 'Buscar',
      preview: { title: 'Índice', rows: [['Carpetas', '—'], ['Archivos', '—'], ['Actualizado', '—']] },
      features: [
        ['Busca en todas las rutas', 'Revisa las carpetas de red conectadas y configuradas en LumaCast.'],
        ['Dentro de comprimidos', 'Mira las rutas dentro de archivos .zip y .rar.'],
        ['Índice en el equipo', 'Guarda las rutas en un documento local para buscar al instante.'],
        ['Solo lo nuevo', 'Al detectar cambios revisa solo esa carpeta para sumar los archivos nuevos.'],
        ['Solo la ubicación', 'Muestra si el archivo existe y dónde está; no lo entrega.']
      ],
      decisions: ['Los .rar necesitan una herramienta externa con su propia licencia.', 'Cada cuánto revisar cambios (Windows no avisa bien en carpetas de red).'],
      settings: ['Carpetas que se incluyen', 'Incluir .zip y .rar', 'Cada cuánto actualizar el índice'],
      help: 'Busca en qué carpeta de red, .zip o .rar está un archivo. Solo muestra la ubicación.'
    },
    {
      id: 'ai', icon: 'ai', name: 'Asistente IA', tagline: 'Consultas con Gemini y su consumo real.', level: 'Alta',
      action: 'Preguntar',
      preview: { title: 'Consumo', rows: [['Cuota', '—'], ['Usado este mes', '—']] },
      features: [
        ['Preguntas en lenguaje natural', 'Consultas de información con IA desde LumaCast.'],
        ['Cuota y consumo', 'Muestra el uso real de Gemini.'],
        ['Cuenta de Google', 'Inicia sesión con Google con una cuenta que ya existe, o usa una clave de la empresa.']
      ],
      decisions: ['Google no permite que una app cree cuentas automáticamente.', 'Clave de Gemini de la empresa o inicio de sesión con Google.', 'Política de TI sobre qué datos se pueden consultar.'],
      settings: ['Cuenta de Google o clave de la empresa', 'Límite de consumo'],
      help: 'Asistente con Gemini para consultas. Muestra la cuota y el consumo.'
    }
  ];

  const make = (tag, className, text) => { const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = text; return element; };
  function icon(name) {
    const wrap = make('span', 'lab-icon');
    wrap.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.lab}</svg>`;
    return wrap;
  }
  function chips(tool) {
    const row = make('span', 'lab-chips');
    row.append(make('span', 'lab-chip lab-chip-dev', tool.live ? 'Disponible' : 'En desarrollo'));
    if (tool.critical) row.append(make('span', 'lab-chip lab-chip-critical', 'Crítico'));
    row.append(make('span', 'lab-chip lab-chip-level', 'Dificultad: ' + tool.level));
    return row;
  }
  function renderList(container, onOpen) {
    container.replaceChildren();
    for (const tool of tools) {
      const card = make('button', 'lab-card'); card.type = 'button'; card.dataset.tool = tool.id;
      const text = make('span', 'lab-card-text');
      text.append(make('strong', '', tool.name), make('span', '', tool.tagline), chips(tool));
      card.append(icon(tool.icon), text);
      card.onclick = () => onOpen(tool.id);
      container.append(card);
    }
  }
  function renderDetail(container, id) {
    const tool = tools.find(item => item.id === id); if (!tool) return null;
    container.replaceChildren();
    const side = make('div', 'lab-side');
    const head = make('div', 'lab-hero');
    head.append(icon(tool.icon));
    const headText = make('div', 'lab-hero-text'); headText.append(make('p', 'lab-tagline', tool.tagline), chips(tool));
    head.append(headText); side.append(head);
    if (tool.panels) {
      const panels = make('div', 'lab-panels');
      for (const name of tool.panels) {
        const panel = make('div', 'lab-panel');
        panel.append(make('strong', '', name), make('span', 'lab-dot', 'Sin configurar'));
        const actions = make('div', 'lab-panel-actions');
        for (const label of ['Probar', 'Cola', 'Página de prueba']) { const b = make('button', 'secondary', label); b.type = 'button'; b.disabled = true; actions.append(b); }
        panel.append(actions); panels.append(panel);
      }
      side.append(panels);
    } else if (tool.preview) {
      const box = make('div', 'lab-preview');
      box.append(make('p', 'lab-section', tool.preview.title));
      const list = make('dl', 'lab-rows');
      for (const [term, value] of tool.preview.rows) { const row = make('div'); row.append(make('dt', '', term), make('dd', '', value)); list.append(row); }
      box.append(list); side.append(box);
    }
    const main = make('button', 'primary lab-action', tool.action); main.type = 'button'; main.disabled = !tool.live; main.title = tool.live ? '' : 'Próximamente';
    const note = make('p', 'lab-soon', tool.live ? 'Funciona: cierra OneDrive con el comando oficial de Microsoft y lo vuelve a abrir. No borra archivos. La IA de LumaCast también puede hacerlo.' : 'Vista previa: esta herramienta todavía no funciona.');
    side.append(main, note);
    if (tool.live && tool.id === 'onedrive' && window.tsg?.onedriveStatus) liveOnedrive(side, main, note);
    const info = make('div', 'lab-info');
    info.append(make('p', 'lab-section', 'Qué hará'));
    const features = make('ul', 'lab-features');
    for (const [title, detail] of tool.features) { const li = make('li'); li.append(make('strong', '', title), make('span', '', detail)); features.append(li); }
    info.append(features, make('p', 'lab-section', 'Para activarla'));
    const decisions = make('ul', 'lab-decisions');
    for (const text of tool.decisions) decisions.append(make('li', '', text));
    info.append(decisions);
    container.append(side, info);
    return tool;
  }
  // OneDrive: estado real y reinicio (cerrar y abrir) desde LumaCast.
  function liveOnedrive(side, button, note) {
    const values = [...side.querySelectorAll('.lab-rows dd')];
    const fill = state => {
      const accounts = (Array.isArray(state?.cuentas) ? state.cuentas : [state?.cuentas]).filter(Boolean);
      values[0].textContent = !state || state.error ? 'No se pudo revisar' : !state.instalado ? 'No instalado' : state.abierto ? 'Abierto' : 'Cerrado';
      values[1].textContent = accounts.length ? accounts.map(item => item.tipo === 'trabajo' ? 'Trabajo' : 'Personal').join(' y ') : 'Sin cuenta';
      values[2].textContent = accounts[0]?.carpeta || '—'; values[2].title = accounts.map(item => item.carpeta).join('\n');
    };
    void window.tsg.onedriveStatus().then(fill).catch(() => fill(null));
    button.onclick = async () => {
      button.disabled = true; button.textContent = 'Reiniciando…';
      try { const result = await window.tsg.onedriveRestart(); note.textContent = result.message; fill(await window.tsg.onedriveStatus()); }
      catch (error) { note.textContent = String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
      finally { button.disabled = false; button.textContent = 'Reiniciar OneDrive'; }
    };
  }
  window.ToolLab = { tools, renderList, renderDetail, icon };
})();
