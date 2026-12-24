# Servidor de conexión remota de LumaCast

Asigna a cada equipo su ID de 9 dígitos y presenta al equipo de TI con el del usuario. **La pantalla,
el teclado, el mouse y los datos del equipo no pasan por aquí**: van directo entre los dos equipos,
cifrados con WebRTC. Corre en Cloudflare Workers (plan gratis) con un Durable Object.

## Publicarlo (una vez)
Desde esta carpeta:
1. `npx wrangler deploy`
2. `npx wrangler secret put CODIGO_TI` y escribir un código largo elegido por TI. Sin este secreto nadie
   puede iniciar conexiones. Cada técnico lo ingresa una sola vez en LumaCast → Conexión remota.
3. Si la dirección no es `https://lumacast-remoto.lumacast.workers.dev`, cambiarla en `src/remote-link.js`.

Cambiar `CODIGO_TI` no desactiva a los técnicos ya activados.

## Redes que bloquean la conexión directa (opcional)
En Cloudflare → Realtime → TURN Server, crear una clave y guardarla con
`npx wrangler secret put TURN_KEY_ID` y `npx wrangler secret put TURN_KEY_TOKEN`.
