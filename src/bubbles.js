// Burbujas del menú de la barra flotante: catálogo único para el proceso principal, la barra y el editor.
// Cada persona elige cuáles ve (y en qué orden) al hacer clic en el avatar; clic derecho = más opciones.
(function (root) {
  const CATALOG = [
    { id: 'tool-home', name: 'Inicio', icon: '<path d="M3.5 11 12 4l8.5 7"/><path d="M5.5 9.5V19a1 1 0 0 0 1 1H10v-5.5h4V20h3.5a1 1 0 0 0 1-1V9.5"/>' },
    { id: 'tool-cast', name: 'Transmitir pantalla', feature: 'cast', icon: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="M12 13V7.5M9.5 10 12 7.5l2.5 2.5"/>' },
    { id: 'tool-net', name: 'Internet', feature: 'internet', icon: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/><circle cx="12" cy="17" r="1.3" fill="currentColor"/>' },
    { id: 'tool-vpn', name: 'VPN', feature: 'vpn', icon: '<path d="M12 2.8l7.5 3v5.6c0 4.6-3.1 8.6-7.5 9.8-4.4-1.2-7.5-5.2-7.5-9.8V5.8z"/><rect x="9" y="11" width="6" height="5" rx="1.2"/><path d="M10.3 11V9.6a1.7 1.7 0 0 1 3.4 0V11"/>' },
    { id: 'tool-gemini', name: 'Chat con IA', feature: 'ai', icon: '<path d="M12 2.8c.5 5 4.2 8.7 9.2 9.2-5 .5-8.7 4.2-9.2 9.2-.5-5-4.2-8.7-9.2-9.2 5-.5 8.7-4.2 9.2-9.2z"/>' },
    { id: 'tool-capture', name: 'Captura de pantalla', command: 'capture', feature: 'capture', icon: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M8.5 15.5l3-3 2 2 2.5-3"/>' },
    { id: 'tool-record', name: 'Grabar pantalla', command: 'record', page: 'home-record', feature: 'record', icon: '<rect x="3" y="5" width="13" height="14" rx="2.5"/><path d="M16 10.5 21 7.5v9l-5-3z"/><circle cx="9.5" cy="12" r="2.6"/>' },
    { id: 'tool-remote', name: 'Conexión remota', command: 'remote', page: 'home-remote', feature: 'remote', icon: '<path d="M3 5.5A1.5 1.5 0 0 1 4.5 4h9A1.5 1.5 0 0 1 15 5.5V12a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 12z"/><path d="M7 17h4M9 13.5V17"/><rect x="13" y="10" width="8" height="10" rx="1.5"/><path d="M16.2 17.5h1.6"/>' },
    { id: 'tool-voice', name: 'Transcripción', command: 'voice', page: 'home-voice', feature: 'voice', icon: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>' },
    { id: 'tool-fixall', name: 'Arregla todo', command: 'fixall', page: 'home-fixall', feature: 'fixall', icon: '<path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3.5-3.5"/><path d="M14.7 6.3 13 4.6a4 4 0 0 0-5.3 5.3L3 14.6 6.4 18l4.7-4.7"/>' },
    { id: 'tool-diag', name: 'Diagnóstico del PC', command: 'diag', page: 'home-diag', feature: 'diag', icon: '<path d="M3 12h4l2-5 4 10 2-5h6"/>' },
    { id: 'tool-osupdates', name: 'Actualizar Windows', command: 'osupdates', page: 'home-osupdates', feature: 'osupdates', icon: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><path d="M17 13v6M14.5 16.5 17 19l2.5-2.5"/>' },
    { id: 'tool-drivers', name: 'Controladores', command: 'drivers', page: 'home-drivers', feature: 'drivers', icon: '<rect x="4" y="7" width="16" height="10" rx="2"/><path d="M8 7V4M12 7V4M16 7V4M8 20v-3M12 20v-3M16 20v-3"/><path d="M9.5 12h5"/>' },
    { id: 'tool-tpm', name: 'TPM', command: 'tpm', page: 'home-tpm', feature: 'tpm', icon: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 10h4v4h-4zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>' },
    { id: 'tool-sap', name: 'SAP', command: 'sap', page: 'home-sap', feature: 'sap', icon: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M8 13.5l2.6 2.5L16 11"/>' },
    { id: 'tool-dock', name: 'Dock del escritorio', command: 'dock', feature: 'dock', icon: '<rect x="3" y="4" width="18" height="12" rx="2"/><rect x="6" y="17.5" width="12" height="3" rx="1.5"/><path d="M8.5 19h.01M12 19h.01M15.5 19h.01"/>' }
  ];
  const IDS = CATALOG.map(item => item.id), DEFAULT = ['tool-home', 'tool-cast', 'tool-net', 'tool-vpn', 'tool-gemini'];
  const SETTINGS = ['tool-menu', 'tool-theme', 'tool-update', 'tool-weather', 'tool-edit'];
  // Lista válida: solo burbujas del catálogo, sin repetir y con al menos una; si no, la de siempre.
  function clean(list) { const seen = [...new Set(Array.isArray(list) ? list : [])].filter(id => IDS.includes(id)); return seen.length ? seen : [...DEFAULT]; }
  // Giro del menú cuando no caben todas: lugar de la burbuja i (0 = primer lugar del arco) y cuánto se ve (0 a 1).
  function spinSlot(i, offset, total, slots) {
    const s = ((((i - offset + 1) % total) + total) % total) - 1;
    return { s, seen: s < 0 ? 1 + s : s <= slots - 1 ? 1 : Math.max(0, slots - s) };
  }
  const api = { CATALOG, IDS, DEFAULT, SETTINGS, clean, spinSlot };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.LumaBubbles = api;
})(typeof window === 'undefined' ? globalThis : window);
