# Servidor de Gemini para LumaCast

Permite usar Gemini en LumaCast **sin cuenta ni clave para los usuarios**. Corre en Cloudflare
Workers (plan gratis), no en los PC: LumaCast le envía la conversación y el servidor la pasa a
Gemini con una sola clave guardada como **secreto en Cloudflare** (nunca en GitHub ni en los PC).

Protección: solo modelos `gemini-2.5-flash` y `gemini-2.5-flash-lite`, respuestas de hasta 1500
tokens, conversaciones de hasta 256 KB, y un máximo de 20 solicitudes por minuto por equipo y 40 por
minuto por IP. Cada equipo se identifica con un número anónimo al azar (`ai-install.id`).

## Publicarlo (una vez)
1. Crear la clave gratis de Gemini en https://aistudio.google.com/apikey con la cuenta de Google
   que será dueña del servicio.
2. Crear una cuenta gratis en https://dash.cloudflare.com.
3. Desde esta carpeta: `npx wrangler login` (se abre el navegador para autorizar) y
   `npx wrangler deploy`. Anota la dirección `https://lumacast-gemini.<tu-subdominio>.workers.dev`.
4. En Cloudflare: Workers & Pages → lumacast-gemini → Settings → Variables and Secrets → Add →
   tipo **Secret**, nombre `GEMINI_API_KEY`, valor = la clave del paso 1 → Deploy.
5. Poner la dirección en `GEMINI_SERVER` de `src/ai.js` y publicar una versión de LumaCast.

## Límites y costos
- Cloudflare Workers gratis: 100.000 solicitudes al día.
- Gemini gratis: cupo por minuto y por día **compartido entre todos los usuarios**. Si se agota,
  LumaCast avisa «Se acabó el uso gratis de Gemini por ahora». Para más uso, activar facturación en
  el proyecto de Google AI Studio; no hay que cambiar nada en LumaCast.
- En el plan gratis, Google puede usar lo que se escribe para mejorar sus productos.
