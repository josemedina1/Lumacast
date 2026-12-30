# Servidor de conexión remota de LumaCast

Asigna a cada equipo su ID de 9 dígitos y presenta a los dos que quieren conectarse. La pantalla,
el teclado, el mouse y los datos del equipo van directo entre los dos equipos, cifrados con WebRTC. Si una
red bloquea ese camino, los mismos paquetes pasan por `relay.js`: siguen cifrados de extremo a extremo, así
que el servidor los reenvía sin poder verlos y no guarda nada. Corre en Cloudflare Workers (plan gratis) con un Durable Object.

## Publicarlo (una vez)
Desde esta carpeta:
1. `npx wrangler deploy`
2. `npx wrangler secret put CODIGO_TI` y escribir un código largo elegido por TI. Es opcional: agrega
   el panel con el estado del equipo y los arreglos. Cada técnico lo ingresa una sola vez en LumaCast → Conexión remota.
3. Si la dirección no es `https://lumacast-remoto.lumacast.workers.dev`, cambiarla en `src/remote-link.js`.

Cambiar `CODIGO_TI` no desactiva a los técnicos ya activados.

## Redes que bloquean la conexión directa
El respaldo (`relay.js`, dirección `/paso`) funciona sin configurar nada y usa el puerto 443. Solo entran los dos
equipos de una sesión aceptada, con una clave por lado que vale solo para esa sesión. Al llegar a 1,5 millones de mensajes en el día se corta
solo el respaldo, para no agotar el plan gratis; una sesión con movimiento constante usa unos 50 por segundo.

Para un uso mayor (opcional), TURN:
En Cloudflare → Realtime → TURN Server, crear una clave y guardarla con
`npx wrangler secret put TURN_KEY_ID` y `npx wrangler secret put TURN_KEY_TOKEN`.
