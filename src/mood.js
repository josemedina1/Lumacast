// Emociones del avatar según cómo le hablan en el chat y cómo resultó lo que se le pidió. Se detecta en
// este equipo con palabras y signos: no gasta consultas de IA ni envía nada.
(function (root) {
  const word = list => new RegExp('(^|[^a-záéíóúüñ])(' + list + ')(?=$|[^a-záéíóúüñ])', 'i');
  const EMOTES = { feliz: '😄', amor: '🥰', risa: '😂', triste: '🥺', enojo: '😰', sorpresa: '😮', saludo: '👋', despedida: '😴', animo: '🤗', pensando: '🤔', trabajando: '🛠️', listo: '🥳', error: '😟' };
  // En orden: lo más claro primero («no gracias, inútil» es enojo).
  const RULES = [
    ['enojo', word('in[uú]til(es)?|est[uú]pid[oa]s?|tont[oa]s?|idiotas?|imb[eé]cil(es)?|weon(es)?|we[oó]n|hue[vb][oó]n|mierda|ctm|csm|malditos?|maldita|basura|porquer[ií]a|callate|c[aá]llate|p[eé]simo|no sirves( para nada)?|me tienes hart[oa]|hart[oa]|odio|qu[eé] rabia|chucha|puta|culia[od]o?')],
    ['animo', word('estoy (muy |tan |bien )?(triste|mal|cansad[oa]|agotad[oa]|estresad[oa]|deprimid[oa]|aburrid[oa]|enferm[oa])|me siento (muy |tan )?(mal|triste|sol[oa])|mal d[ií]a|quiero llorar|no doy m[aá]s')],
    ['amor', word('te (quiero|amo|adoro)|te quiero mucho|eres (el|la|lo) (mejor|m[aá]ximo|m[aá]xima)|eres (muy )?(lind[oa]|genial|tiern[oa]|hermos[oa]|bacan|bac[aá]n|crack|seca|seco)|qu[eé] (lind[oa]|tiern[oa])( eres)?|besos?|abrazos?')],
    ['risa', /(ja|je|ji){2,}|ajaja|\bxd+\b|\blol\b(?! *(no|se))|😂|🤣/i],
    ['triste', word('no (me )?(funcion[oó]|sirvi[oó]|result[oó]|ayudaste)|sigue (igual|mal|fallando|sin funcionar)|no entiendes|me decepcionas|te equivocaste|qued[oó] mal|qu[eé] pena')],
    ['feliz', word('(muchas |mil )?gracias|te pasaste|se agradece|excelente|perfecto|buen[ií]simo|genial|bacan|bac[aá]n|la ra[jz]a|incre[ií]ble trabajo|bien hecho|buen trabajo|felicitaciones|funcion[oó]|qued[oó] (bien|perfecto|listo)|s[uú]per bien')],
    ['sorpresa', /\b(wow|guau|no puede ser|en serio|increíble|increible|qué loco|que loco)\b|[?!¿¡]{3,}/i],
    ['despedida', word('chao|chau|adi[oó]s|buenas noches|hasta (ma[nñ]ana|luego)|nos vemos')],
    ['saludo', /^\s*[¡!]*(hola+|holi|buen(os|as) (d[ií]as|tardes)|buenas|qu[eé] tal|hey|saludos)(?=$|[^a-záéíóúñ])/i]
  ];
  function moodOf(text) {
    const value = String(text || '').slice(0, 2000);
    // Los avisos internos («[Resultado de la tarea…») no son del usuario.
    if (!value.trim() || /^\s*\[/.test(value)) return null;
    const found = RULES.find(([, match]) => match.test(value));
    if (found) return found[0];
    // Un mensaje largo todo en mayúsculas suena a grito.
    const letters = value.replace(/[^a-záéíóúüñ]/gi, '');
    return letters.length >= 12 && letters === letters.toUpperCase() && /\s/.test(value.trim()) ? 'enojo' : null;
  }
  // Lo que siente el avatar con un mensaje: del usuario, o el resultado de una tarea que se ejecutó.
  function feeling(text) { return /^\[Resultado de la/.test(text) ? resultMood({ failed: !/termin[oó] bien/i.test(text), acted: true }) : moodOf(text); }
  // Cómo terminó: algo falló, se hizo una acción o solo se conversó (null).
  function resultMood({ failed = false, acted = false } = {}) { return failed ? 'error' : acted ? 'listo' : null; }

  // Muestra la emoción en un contenedor del avatar: burbuja con el gesto y un movimiento corto.
  function show(host, mood, time = 3200) {
    if (!host || !EMOTES[mood]) return false;
    let bubble = host.querySelector(':scope > .mood-emote');
    if (!bubble) { bubble = root.document.createElement('span'); bubble.className = 'mood-emote'; bubble.setAttribute('aria-hidden', 'true'); host.append(bubble); }
    clearTimeout(host.moodTimer);
    bubble.textContent = EMOTES[mood];
    delete host.dataset.mood; void host.offsetWidth; host.dataset.mood = mood;
    if (time) host.moodTimer = setTimeout(() => clear(host), time);
    return true;
  }
  function clear(host) { if (!host) return; clearTimeout(host.moodTimer); delete host.dataset.mood; }
  const api = { EMOTES, moodOf, feeling, resultMood, show, clear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LumaMood = api;
})(typeof window !== 'undefined' ? window : globalThis);
