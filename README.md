# LumaCast 0.23.7

<p align="center">
  <a href="https://github.com/josemedina1/Lumacast/releases/latest/download/LumaCast-Instalador.exe"><img alt="Descargar LumaCast para Windows" src="docs/descargar.svg" width="360"></a>
</p>
<p align="center"><sub>Descarga siempre la última versión. Ábrela y sigue los pasos; después LumaCast se actualiza solo. · <a href="https://github.com/josemedina1/Lumacast/releases">Todas las versiones</a></sub></p>

Aplicación de escritorio Windows x64 para compartir una pantalla o una ventana con otro PC en la misma red. Una transmisión a la vez, con imagen y audio del equipo opcional; la transmisión no usa el micrófono. Incluye conexión remota para TI y herramientas de reparación de Windows.

## Cambios de esta entrega

### Grabar pantalla, menú más corto y mejor transcripción (nuevo)
- **Grabar pantalla:** una zona o la pantalla completa, con micrófono, audio del PC y cámara a elección. Se puede pausar, y el video MP4 queda en Videos\Grabaciones-LumaCast.
- **Al elegir la zona y mientras grabas** se puede silenciar el micrófono, apagar la cámara o cambiar de dispositivo con sus flechas, sin cortar el video. La selección se abre al instante.
- **Burbujas a tu gusto:** elige cuáles muestra el menú del avatar y en qué orden (tuerca → Burbujas). Si no caben, giran a su alrededor con la rueda del mouse.
- **Dock del escritorio:** la lista de apps muestra sus iconos, en tarjetas del mismo tamaño.
- **La tuerca** ya no abre la configuración de la transmisión en otros módulos, y «Volver» regresa a donde estabas.
- **Transcripción detecta el idioma sola,** frase por frase (español, inglés, portugués e italiano), y usa el modo preciso del motor. Sigue sin usar internet.
- **Menú lateral:** al esconderse deja los iconos, con el nombre al pasar el mouse. ☰ lo muestra y lo esconde.
- **Arregla todo** reúne Diagnóstico del PC, Actualizar Windows, Controladores, TPM y SAP. Las reparaciones con casillas están en «Opciones avanzadas».
- **TPM:** historial de 60 días, lo que piden los juegos, aviso antes de que falle y búsqueda de la BIOS oficial.
- **Conexión remota:** «Mis equipos» guarda los equipos con el nombre que elijas.
- **Test de velocidad más fiel:** usa dos servidores en Santiago a la vez, descarta el arranque de la conexión y mide el ping real. Si un servidor limita las pruebas, sigue con el otro.
- **IA:** el perfil de TI se cambia en Configuraciones; la lista de modelos muestra cuánto llevas usado de cada uno.

### Transcripción de reuniones (nueva)
- **Inicio → Transcripción** pasa la voz a texto en vivo: español, inglés, portugués e italiano, con puntuación y la hora de cada intervención.
- Escucha el micrófono (reuniones presenciales), el audio del PC (Teams, Meet, Zoom) o los dos; con los dos separa «Yo» de «Reunión». También transcribe un archivo de audio o video.
- **Sin internet:** usa [TinyASR](https://github.com/dkaraush/tinyasr) (Apache 2.0) dentro del equipo. El audio no se guarda; el texto se guarda solo y se puede copiar, exportar a .txt o borrar.
- «Resumir con IA» es opcional y solo funciona al presionarlo: envía el texto a la IA de LumaCast.

### Conexión remota entre cualquier par de equipos
- Cualquier LumaCast puede conectarse a otro con su ID de 9 números; la otra persona siempre acepta y elige «Solo ver» o «Ver y controlar».
- Se usa dentro de la ventana principal, sin abrir otra, y separa los dos casos: «Entrega esta ID» (quien necesita ayuda) y «Pega la ID que te dieron» (quien se conecta), con los pasos de cada uno. «Pegar» encuentra la ID aunque venga dentro de un mensaje.
- Si una red bloquea la conexión directa, LumaCast cambia sola a un paso de respaldo por internet (puerto 443), con la imagen cifrada de extremo a extremo. Si la conexión se corta, vuelve sola en vez de cerrarse.
- El código de TI ya no es obligatorio: solo agrega el panel con el estado del equipo y los arreglos.
- Necesita la central de `server/remoto` publicada.

### Juegos, VPN a elección, perfiles de TI y avatar con emociones (nuevo)
- **La barra flotante no interrumpe juegos:** con un juego, video o presentación a pantalla completa, la barra y el dock se esconden sin quitarle el foco, y vuelven solos al terminar.
- **Al iniciar Windows** solo aparece la barra flotante, en la esquina inferior izquierda; la ventana de LumaCast no se abre sola, ni siquiera en equipos sin configurar.
- **VPN a elección:** el instalador pregunta si instalar FortiClient y el servicio LumaCast VPN. Después se instalan o quitan en la tuerca → **Instalación de la VPN**.
- **Perfiles de TI** (tuerca → **Perfil de TI**): **TI personal** usa los modelos gratis; **TI empresa** usa Claude con la clave de API de la empresa e InsideOps con el token de cada persona. Cada perfil tiene sus chats, y lo de la empresa nunca pasa a los modelos gratis. La clave y el token quedan cifrados en el equipo.
- **La IA hace lo que se le pide:** si un modelo se niega o solo da instrucciones, LumaCast le pide que use sus herramientas. Se agregan la BIOS y las actualizaciones de Windows. Lo que necesita administrador sigue pidiendo un clic del usuario y el permiso de Windows.
- **BIOS:** LumaCast revisa el modelo, el cargador, la batería y BitLocker. Si Windows Update ofrece la BIOS, la instala; si no, abre el programa oficial de la marca (Dell, Lenovo o HP) o su página de soporte.
- **El avatar reacciona** a cómo le hablan (saludo, cariño, risa, enojo, pena…) y a cómo resultó la tarea. Se detecta en el equipo, sin gastar consultas.

### Conexión remota para TI (nueva)
- **Cada equipo tiene su ID** de 9 números, asignada sola. Está en Inicio → **Conexión remota**.
- **El usuario siempre decide:** ve quién se quiere conectar y un código de 4 números para confirmarlo, y elige **Ver y controlar**, **Solo ver** o **Rechazar**. Durante la conexión tiene una barra visible con **Pausar control** y **Terminar**.
- **Imagen directa entre los dos equipos**, cifrada, con mouse y teclado. Se puede cambiar de pantalla y de calidad (automática, más fluido o más nítido).
- **Panel de TI:** nombre del equipo, nombre y correo de la cuenta Microsoft, procesador, RAM, gráficos y disco en vivo, qué programa usa cada cosa, datos del equipo, programas de inicio y diagnóstico completo.
- **Análisis al conectarse:** LumaCast detecta los problemas comunes sin usar IA; un modelo liviano explica la causa y otro propone la solución. Cada uno recibe un resumen corto, sin nombres ni correos.
- **Soluciones con un clic:** cerrar programas, dar prioridad al programa de trabajo, quitar programas del inicio, liberar espacio, reparar impresoras, sonido u hora, y reiniciar servicios. Todo queda en el registro del equipo.
- Por seguridad de Windows, las ventanas de administrador y los permisos (UAC) los debe atender el usuario.

### Asistente de IA: consumo por modelo
- **El porcentaje cambia con el modelo elegido:** cada Gemini tiene su propia cuota; GPT-OSS, Llama y Mistral comparten una sola, porque así la entrega Cloudflare.
- Si el servidor avisa que el cupo de hoy se acabó, el aro lo muestra al 100 % con la hora en que se repone.

### Panda rojo (nuevo avatar)
- En el lápiz del avatar, **Panda rojo**: mueve la cola y las orejas, parpadea y mira al mouse. También está en la barra flotante.
- Color nuevo **Cobre**, disponible para todos los personajes.

### Menos consumo
- **Receptor en espera:** su animación descansa a los 12 segundos y vuelve al mover el mouse o al recibir una transmisión. El procesador baja de cerca de 1 % a casi 0 %.
- **Actualizaciones de LumaCast:** se buscan cada 15 minutos (antes cada minuto), y también al iniciar, al volver de suspensión, al desbloquear Windows o al abrir la ventana.

### Funciones visibles (nueva)
- **Elige qué muestra LumaCast en cada equipo:** Inicio → tuerca → **Funciones visibles**. **Solo transmitir** deja únicamente «Transmitir pantalla», por ejemplo en los PC de una sala de reuniones; también se puede elegir función por función.
- Lo oculto desaparece de Inicio, del menú ☰, de la barra flotante y de los atajos. En «Solo transmitir» tampoco se ve el menú ☰.
- En «Solo transmitir», la ventana de Inicio es pequeña: solo el botón. Crece al elegir qué compartir y al transmitir, y vuelve a achicarse al terminar.
- **Avatar** y **Barra flotante** también se pueden ocultar. Sin barra flotante, al minimizar o cerrar, el emisor queda en la barra de tareas de Windows y el receptor en el icono junto al reloj.
- **Para volver al panel:** la tuerca ⚙ de siempre, arriba a la derecha, Ctrl + Shift + F, o clic derecho en el icono junto al reloj → **Funciones visibles**. Con un **PIN** opcional, solo TI puede cambiarlo.

### Aviso de actualizaciones de Windows
- **La barra flotante avisa cuando hay actualizaciones de Windows por instalar:** el avatar dice «Tienes actualizaciones pendientes» en un globo de texto. Un clic en el globo abre Actualizar Windows.
- Revisa una vez al día y solo consulta: no descarga, no instala ni quita pausas. Mientras sigan pendientes, el aviso se repite cada 4 horas; nunca durante una transmisión.

### VPN
- **FortiClient ya no aparece en pantalla al conectar:** su ventana se abre transparente y sin botón en la barra de tareas. Si el usuario lo abre por su cuenta, se ve normal.
- Servicio LumaCast VPN 1.0.2 (OpenConnect): al desconectar ya no se cierra solo ni demora 10 segundos.

### SAP: carpetas del servidor y errores (nueva)
- **Revisa por qué se desconecta la carpeta del servidor** (`b1_shr` y las que agregues): red, VPN, nombre del servidor, clave, permisos o políticas de Windows. Explica la causa y ofrece el arreglo.
- **Guardar la clave:** se escribe en el cuadro de Windows, se prueba una vez y la guarda Windows con el mismo nombre que usa SAP. LumaCast nunca la ve.
- **Vigilar:** usa la carpeta cada 4 minutos para que Windows no la suelte, la reconecta si se corta y anota hora y causa. Si la clave es rechazada no insiste, para no bloquear la cuenta.
- **Libros Legales:** avisa si el complemento quedó sin su conexión guardada y cómo dejarla fija.
- **Errores de SAP 10:** lee los registros del cliente y muestra causa y solución. También puedes pegar un mensaje; si no es conocido, lo explica la IA sin recibir servidores, rutas ni correos.

## Cambios de 0.23.7

### Descarga directa
- El README tiene un botón **Descargar** que baja siempre la última versión de LumaCast desde GitHub.
- La página de cada versión en GitHub muestra arriba un botón grande de descarga y una tabla «Descargas» con ícono, tamaño, SHA-256 y botón por archivo (primero el instalador recomendado); luego las novedades y los pasos para instalar.

### Dock del escritorio (nuevo)
- Configuraciones (tuerca de Inicio o menú ☰ → Preferencias) → **Dock del escritorio**. Viene apagado: solo aparece si lo activas.
- Una barra con tus accesos directos, al estilo del Dock de macOS: **abajo, arriba, a la izquierda o a la derecha** de la pantalla, sobre la barra de tareas.
- Al activarlo trae las apps comunes que tenga el equipo (Explorador, Chrome, Edge, Outlook, Word, Excel, PowerPoint, Teams). Agrega más con **Agregar app** (buscador de las apps instaladas), **Programa o archivo…** o **Carpeta…**, o con el «+» del dock.
- Los iconos son los de Windows en alta calidad y se agrandan al pasar el mouse. Clic para abrir; clic derecho para abrir su ubicación, moverlo o quitarlo; arrastra un ícono para cambiarlo de lugar.
- Opción **Ocultar automáticamente**: se esconde y vuelve al llevar el mouse a ese borde.

## Cambios de 0.23.6

### Captura de pantalla (nueva)
- **AltGr + S** en cualquier momento (o el botón «Captura de pantalla» del inicio) congela la pantalla donde está el mouse, como Lightshot.
- Cuatro formas: **Rectángulo** (se arrastra y luego se ajusta con las agarraderas o se mueve), **Círculo** (siempre redondo), **Libre** (se dibuja el contorno manteniendo el clic) y **Pantalla completa**.
- **Destacar:** recuadros de color (rojo, amarillo, verde, azul o rosado) sobre la captura, con Deshacer.
- **Copiar** deja la imagen en el portapapeles; **Guardar** pregunta dónde (propone Imágenes\Capturas-LumaCast, con fecha y hora) en el formato elegido: PNG, JPG o WEBP. El círculo y el contorno libre quedan con fondo transparente en PNG y WEBP.
- Atajos: R, C, L y P cambian la forma; D destaca; Ctrl + Z, Ctrl + C, Ctrl + S y Esc.

### Servicio de LumaCast al día
- Arreglo: después de «Actualizar servicio» el chat seguía pidiendo actualizarlo, porque el servicio nuevo se identificaba con la versión anterior. Ahora queda reconocido y la IA hace el arreglo (vaciar la cola, reiniciar el servicio de impresión…).
- Las actualizaciones automáticas de LumaCast también actualizan el servicio cuando la versión nueva trae uno más reciente (Windows pide permiso de administrador esa vez).
- El selector de modelos del chat es una lista simple, sin títulos de grupo.
- **Imprimir sin confirmar:** «imprime una hoja que diga…» o «imprime este PDF» ya no pide «Ejecutar»: la IA imprime al instante un texto o un documento de tu carpeta personal (PDF, Word, Excel, PowerPoint, imágenes o texto) en la impresora predeterminada o la que digas.

### La IA ejecuta tareas en el equipo (0.23.6)
- **Tareas directas:** la IA imprime la página de prueba de Windows, cambia la impresora predeterminada y abre programas, carpetas y pantallas de configuración (Bluetooth, sonido, Wi-Fi, Windows Update…) sin pasar por el servicio.
- **Cualquier otra tarea:** si ninguna herramienta la hace, la IA prepara un comando de PowerShell. El chat muestra qué hará y el comando completo; solo se ejecuta cuando el usuario presiona «Ejecutar» (las de administrador piden el permiso de Windows). El resultado vuelve a la IA, que sigue con la conversación. Cada tarea corre una sola vez y queda en el Registro de Configuraciones.
- **Servicio desde el chat:** si un arreglo necesita el servicio de LumaCast y está desactualizado o sin activar, el chat muestra el botón «Actualizar servicio» (o «Activar servicio»); al aceptarlo, la IA reintenta sola.
- Arreglo: las revisiones de la IA ya no fallan cuando PowerShell muestra «Preparando módulos para el primer uso».
- **Mientras responde**, el chat dice «Ejecutando tareas…» cuando le pides una acción (imprimir, abrir, crear, reiniciar…) o cuando la IA empieza a hacer algo en el equipo, y «Pensando…» cuando es una pregunta.

### Modelos gratis sin cuenta ni clave
- Configuraciones de la IA → **Modelos** ya no pide claves: solo muestra los **Modelos gratis de LumaCast** (listos para usar) y la IA local opcional. Las claves guardadas por versiones anteriores siguen funcionando y se pueden quitar.
- El selector del chat ofrece: **Gemini** (Google), **GPT-OSS 120B y 20B** (OpenAI), **Llama 3.3 70B** (Meta) y **Mistral Small 3.1**. Todos aceptan las herramientas y los agentes de LumaCast.
- Los modelos abiertos corren en el servidor de LumaCast con Cloudflare Workers AI (cupo gratis diario de la cuenta, sin clave de nadie). Si Gemini se satura o llega a su límite, LumaCast cambia solo a GPT-OSS, y al revés.

### Sacudidas
- Al sacudir fuerte la burbuja, las **estrellas de mareo** giran mientras la sacudes y siguen al soltarla.
- El globo dice frases al azar sin repetir la anterior (16 frases), y con la sacudida fuerte cambia a frases de mareo («¡Veo estrellas!», «¡Todo da vueltas!»…).

### Agentes especialistas y cambio automático de modelo
- La IA trabaja con **agentes por rol**: Redes y VPN, Impresoras, Office y OneDrive, Diagnóstico del PC, Tareas y Soporte general. Un enrutador local (sin gastar consultas) elige el agente según lo que pides; si sigues conversando, continúa el mismo.
- Cada agente recibe solo las herramientas de su área: respuestas más precisas, menos tokens por consulta y espacio para sumar herramientas nuevas sin chocar con el límite de 30.
- Si el pedido mezcla áreas, el agente **deriva** a otro especialista en la misma respuesta. El chat muestra qué agente respondió (por ejemplo «Agente: Impresoras → Office y OneDrive»).
- **Cambio automático de modelo:** si el modelo elegido llega a su límite, se cae o no responde, LumaCast sigue con otro modelo conectado que acepte herramientas (Gemini de LumaCast, Gemini con clave, Groq, OpenRouter o la IA local), sin repetir lo que ya hizo, y avisa en una línea a cuál cambió. Con el tope diario del Gemini de LumaCast alcanzado también pasa a otro modelo, si hay uno conectado.

### El clima sigue tu ubicación
- El clima de la barra y de LumaCast usa siempre la ubicación real del equipo y se actualiza solo: cada pocos minutos, al cambiar de red Wi-Fi o cable, y al volver de suspensión o desbloquear el equipo.
- En la ventana del clima puedes buscar cualquier comuna, ciudad o país: se muestra como «Consultando: …», sin fijarlo, y «Volver a mi ubicación» regresa al clima automático. El lugar fijado a mano de versiones anteriores se descarta.

### Burbuja flotante con mini chat (0.23.5)
- **Nuevo diseño en la esquina:** la barra sobre la barra de tareas es más compacta, con el avatar a la izquierda. A su lado muestra el clima unos segundos y luego la conexión: icono Wi-Fi o de cable en verde (hasta 80 ms), amarillo (hasta 200 ms) o rojo (más lenta o sin red), con los ms debajo. Se repite en ciclo.
- **Burbuja de Gemini en el clic izquierdo:** entre las burbujas hay una con el icono de Gemini; al tocarla se abre una mini ventana de chat con la IA (la × la cierra sin cerrar el menú). Muestra la conversación, los avisos de lo que hizo la IA y botones para reparar o abrir el módulo. La ventana del chat se abre al lado de las burbujas, sin taparlas.
- **Burbujas en anillo y en orden:** al abrir el menú, las burbujas brotan una tras otra empezando por «Inicio» (o «Ir a LumaCast» en el clic derecho) y rodean al avatar en un solo anillo, separadas por igual. Junto a un costado, arriba o en una esquina forman un arco seguido hacia el lado libre, siempre en el mismo orden y nunca en una segunda fila.
- **Mover no es lanzar:** la burbuja solo sale volando al costado con un golpe brusco del mouse al soltarla (muy rápido, sin frenar). Moverla rápido para acomodarla, frenar o detenerse antes de soltar la deja donde se soltó.
- **Sacudidas más rápidas:** al sacudir el avatar reclama al segundo (antes, a los 2 s) y queda mareado a los 2 s. Cada mensaje queda 2 s a la vista, aunque se deje de sacudir.
- **Borde iluminado según el fondo:** con el avatar flotando, si el fondo es claro se le dibuja un borde del color del avatar con un brillo tenue; si es oscuro, un borde blanco muy tenue. No se dibuja en la barra de tareas, fijado arriba, ni pegado o cerca de los costados de la pantalla.
- **Historial de chats:** el botón del reloj en el mini chat abre los chats anteriores (los mismos de Inicio, cifrados en este equipo). También hay «Nuevo chat» y «Abrir en LumaCast».
- **Vuelve sola a la esquina:** si nadie hace clic, arrastra o pasa el mouse sobre la burbuja en 10 minutos, vuela sola a la esquina inferior izquierda. Si el equipo no se usa (ni mouse ni teclado) por 30 minutos, LumaCast pasa a la burbuja y queda en la esquina; no lo hace mientras se transmite ni en el equipo receptor.
- **La IA usa los módulos de LumaCast:** cuando se le pide una acción («reinicia mi OneDrive», «conecta la VPN», «mide mi internet») la hace con la herramienta del módulo que corresponde, sin dar pasos para que lo haga el usuario. Nuevas herramientas: revisar y reiniciar OneDrive, medir la velocidad de internet, conectar y desconectar la VPN.
- **Módulo OneDrive y autoguardado disponible:** ya no es solo vista previa. Muestra si OneDrive está abierto, la cuenta (trabajo o personal) y la carpeta, y reinicia OneDrive en un clic con el comando oficial de Microsoft (cierra y vuelve a abrir; no borra archivos).

### Actualizar Windows (nueva)
- Nueva herramienta en Inicio y en el menú ☰: busca, descarga e instala las actualizaciones de Windows desde LumaCast, en segundo plano y sin abrir Windows Update ni otras ventanas.
- Muestra la versión de Windows, las actualizaciones disponibles, el avance de la descarga y de la instalación (barra con porcentaje y estado de cada una) y avisa «Reinicia el equipo para terminar» cuando hace falta. Nunca reinicia sin avisar; «Reiniciar ahora» pide confirmar y da 30 segundos.
- Actualizaciones opcionales (como en «Opciones avanzadas» de Windows: controladores, versiones preliminares y nuevas versiones de Windows) en una lista aparte, con casillas para instalar solo las elegidas.
- Una vez al mes, en la segunda semana (el día después de que Microsoft publica sus parches), instala sola las actualizaciones normales. Si el equipo estaba apagado, lo hace en cuanto se encienda; si falla, reintenta cada 6 horas. Si termina con la ventana de LumaCast cerrada (app en segundo plano), avisa con una notificación.
- Si Windows Update estaba desactivado o en pausa, LumaCast lo vuelve a activar y lo cuenta en pantalla.
- Funciona con el servicio «LumaCast Actualizaciones» (cuenta del sistema, como el servicio VPN), que el instalador deja listo. Si falta, «Activar» lo instala pidiendo permiso de administrador una sola vez. Usa el componente oficial de Windows Update de Microsoft.

### Asistente de IA (nuevo)
- **La IA revisa y repara el equipo:** el asistente trabaja como técnico de soporte en tiempo real. Revisa por su cuenta (programas que más consumen, red y Wi-Fi, impresoras y cola, sonido, espacio en disco, errores de Windows de las últimas 48 horas, programas de inicio, diagnóstico y TPM) y aplica solo los arreglos seguros: renovar la IP, reconectar el Wi-Fi, reiniciar servicios de Windows de una lista cerrada (impresión, sonido, hora, Wi-Fi, Bluetooth, Windows Update, búsqueda y red), vaciar la cola de impresión, cerrar un programa colgado (nunca procesos de Windows ni de seguridad; si es un programa en uso, pregunta antes), reiniciar el Explorador y las reparaciones rápidas de «Arregla todo». Los cambios grandes (red completa con reinicio, Windows Update, archivos del sistema) se siguen confirmando con un botón. La IA no ejecuta comandos inventados: solo usa estas acciones fijas, que corren con permisos de administrador en el servicio de LumaCast (versión 1.3.0; Diagnóstico del PC pide actualizarlo una vez). Nunca toca archivos personales, cuentas, antivirus, firewall ni BIOS.
- **Registro de acciones:** en Configuraciones (la tuerca) → «Registro» se ve todo lo que la IA revisó o cambió en el equipo, con fecha y resultado.
- **Animación del avatar más fluida:** 30 cuadros por segundo alineados con la pantalla (antes 15 con un temporizador que daba tirones); 15 en equipos de gama baja y en la burbuja flotante. Medido: cerca de 2 % de CPU con el avatar animado, y se sigue pausando sola sin uso.
- **Chats y Configuraciones:** el chat hace scroll por dentro sin deformar Inicio. Cada conversación se guarda sola (cifrada, solo en este equipo); en «Configuraciones» (la tuerca) se abren o borran los chats y se eligen modelos y cuentas. Las respuestas se muestran con formato (negritas y listas).
- **Aro de consumo (con %):** al inicio de la barra, a la izquierda del modelo, un aro se llena según el tope diario o semanal (la semana parte el lunes). Al hacer clic muestra los límites con su hora de reinicio; «Ver todo» abre el detalle por proveedor, por acción y las últimas interacciones. Gemini: 250 solicitudes al día y 1.200 a la semana por equipo (cada revisión o arreglo de la IA es parte de una misma consulta); Groq usa su propio límite diario.
- **Gemini, sin cuenta ni clave:** listo al instalar, como modelo por defecto. LumaCast usa el servidor de Gemini de LumaCast (server/gemini, en Cloudflare), que guarda la única clave como secreto en Cloudflare: nunca está en GitHub ni en los PC. Flash Lite por defecto (más rápido) y Flash; si uno está saturado, el servidor pasa solo al otro. Límite de 12 solicitudes por minuto por equipo; el cupo gratis de Gemini es compartido entre todos.
- **Bajo el avatar en Inicio:** un cuadro para conversar con la IA en español («no tengo sonido», «el PC anda lento»), con selector de modelo y conversación que se puede reiniciar con «Nueva».
- **Gemini sin cuenta para los usuarios (clave de empresa):** TI crea una sola clave gratis de Gemini con la cuenta de Google de la empresa y la pega una vez en el equipo marcando «Clave de empresa»; desde ahí todos los usuarios de Windows de ese equipo usan Gemini sin cuenta propia. Se guarda cifrada con DPAPI de equipo en ProgramData\LumaCast. El cupo gratis de Gemini es por clave: lo comparten todos los que la usan.
- **IA local sin cuenta:** con Ollama (gratis, código abierto) instalado, LumaCast descarga un modelo Qwen3 según la RAM (4b con 12 GB o más; 1.7b si no) y la IA corre en el propio equipo, sin internet ni límites.
- **Groq y OpenRouter:** con clave propia u OpenRouter con su cuenta. Las claves personales se guardan cifradas solo para ese usuario.
- **Usa las herramientas de LumaCast:** revisa el diagnóstico del PC (o lo hace), el TPM, abre herramientas y propone reparaciones de Arregla todo con un botón «Reparar ahora»: nunca repara sin tu clic ni ejecuta comandos propios.
- **Uso de la IA:** solicitudes y tokens de hoy y de 7 días por proveedor, por acción (chat, herramientas, lista de modelos) y las últimas interacciones con su tiempo; con Groq y OpenRouter, cuántas solicitudes gratis quedan según el propio proveedor. Se guardan solo números, nunca lo que escribes.
- **Privacidad:** en el plan gratis de Gemini, Google puede usar lo que escribas para mejorar sus productos. No escribas contraseñas ni datos de clientes.

### Controladores (nueva)
- **Todos los dispositivos del equipo** agrupados (tarjeta de video, sonido, red, Bluetooth, cámaras, USB, almacenamiento…), con su versión de controlador, los que tienen problemas primero y un buscador por nombre, fabricante o Id de hardware.
- **Buscar controlador:** busca en el Catálogo de Microsoft Update con la Id de hardware más específica (fabricante, modelo y equipo), nunca con la genérica, y muestra las versiones comparadas con la instalada («más nueva», «la que tienes», «más antigua»). «Buscar en todos» revisa el equipo completo.
- **Instalar sin abrir el navegador:** el servicio de LumaCast descarga el paquete oficial, comprueba su huella y la firma de Microsoft, lo descomprime e instala la carpeta completa con subcarpetas (pnputil), con punto de restauración antes. Si algo no cuadra, no instala nada.
- **Tarjeta de video NVIDIA, dos opciones:** «Actualizar con NVIDIA» instala el último controlador Game Ready oficial, como NVIDIA App (descarga de nvidia.com, firma de NVIDIA verificada, instalación silenciosa); o las versiones del fabricante desde el Catálogo de Microsoft.
- Sin DriverPack ni otras páginas de terceros: sus paquetes son reempaquetados y a veces de otro modelo de equipo, y varios antivirus los marcan.

### Diagnóstico del PC (nueva)
- **Diagnóstico rápido (1 minuto):** sistema, procesador y temperatura, RAM, discos (salud, desgaste, espacio y errores del último mes), tarjeta de video, batería (capacidad restante), red (router, internet y DNS), sonido, dispositivos con error, estabilidad (pantallazos azules, apagados inesperados, cierres de programas), seguridad (antivirus, firewall, arranque seguro, TPM) y software.
- **Test completo (5 a 10 minutos):** además mide el rendimiento con la herramienta de Windows (procesador, memoria, disco y gráficos), revisa el sistema de archivos de C: y los componentes de Windows.
- **Pruebas:** sonido (tono izquierda y derecha), RAM al reiniciar (prueba de memoria de Windows) y acceso al test de internet.
- Cada problema trae su solución con un botón: Arregla todo, Controladores, TPM, Actualizar Windows o el test de internet. El diagnóstico solo lee; no cambia nada.
- **Arregla todo** suma la reparación de **Sonido** (reactiva y reinicia los servicios de audio de Windows). El servicio de LumaCast pasa a la versión 1.2.0.

### Arregla todo (nueva)
- **Repara Windows 10 y 11 desde LumaCast,** al estilo FixWin pero con las herramientas oficiales de Microsoft, en segundo plano y sin ventanas: Red e internet (DNS, Winsock e IP), Impresoras (cola atascada), Windows Update (servicios, caché y catálogo), Archivos de Windows (DISM y SFC), Liberar espacio (temporales y descargas viejas de Windows Update) y Hora de Windows.
- **«Arreglar todo» o solo las que marques,** con avance, resultado de cada una y aviso de Windows al terminar si LumaCast estaba minimizado.
- **Seguro:** antes de reparar crea un punto de restauración (si Restaurar sistema está activo). No cambia políticas de TI, no borra documentos y nunca reinicia sin avisar.

### TPM (nueva)
- **Diagnóstico:** revisa si el TPM está presente, activo y preparado, si espera un reinicio, si está bloqueado por intentos fallidos, el dispositivo en el Administrador de dispositivos, la versión (1.2 o 2.0), la tarea de mantenimiento de Windows, BitLocker y los errores del TPM de las últimas 2 semanas, y explica cada problema en palabras simples.
- **Soluciones:** «Arreglar ahora» prepara el TPM sin borrarlo, reactiva la tarea de mantenimiento de Windows y reinicia el dispositivo TPM con error. Además: arreglar Office/Teams con el error 80090016 y restablecer los PIN de Windows Hello.
- **Para que no vuelva:** el servicio revisa el TPM todos los días y lo prepara de nuevo si Windows lo deja sin preparar. Lo que depende de la BIOS o del fabricante (TPM desactivado, firmware) se explica paso a paso, con aviso de tener la clave de BitLocker a mano. LumaCast nunca borra (limpia) el TPM.

### Menú ☰
- Opciones más compactas y con iconos.
- Al desplegar «En desarrollo», el menú de herramientas se desplaza hasta la lista; las preferencias quedan fijas abajo (ya no hay una lista con scroll propio).
- Preferencias: tema y clima lado a lado en la primera fila; «Actualizaciones LumaCast» siempre en la fila final (debajo, la versión instalada o la nueva disponible).

### Clima
- La búsqueda de comuna, ciudad o país muestra coincidencias mientras escribes (sin botón «Buscar»), con la parte escrita resaltada. Se elige con clic, o con ↑/↓ y Enter.

### Rendimiento (equipos de gama media-baja)
- LumaCast usaba más de 2 núcleos del procesador sin hacer nada (la lava del avatar se redibujaba con un filtro de desenfoque 60 veces por segundo). Ahora las animaciones decorativas avanzan a 15 cuadros por segundo y se detienen con la ventana oculta o minimizada: en reposo pasa de ~240 % a ~15 % de procesador, y la ventana principal usa ~70 MB menos de memoria.
- El avatar pequeño de la barra de título queda quieto.
- Si la barra flotante pasa 3 minutos oculta, sus ventanas se liberan y se crean de nuevo al minimizar. La consulta de ventanas de Windows (PowerShell) se cierra tras 3 minutos sin uso.
- Sin uso, casi sin consumo: si la ventana no tiene el foco y no hay mouse encima por 12 segundos (por ejemplo, trabajando en Excel o el navegador), las animaciones se quedan quietas y vuelven al pasar el mouse. La ventana oculta, sin transmisión, frena sus temporizadores como una pestaña en segundo plano. Medido: ventana visible sin usar ~1,6 % de procesador; minimizada en la barra ~4 %.
- Un solo proceso auxiliar para la red y el fondo de la barra (antes dos, ~45 MB menos) y el globo de la barra se crea al primer uso (~100 MB menos). Todos los procesos auxiliares corren con prioridad baja: Excel, Outlook, el navegador o Photoshop van primero.
- Equipos de gama baja (≤ 4 núcleos o poca memoria): animaciones a 8 cuadros por segundo y JavaScript optimizado para usar menos memoria.

### Inicio con Windows
- LumaCast inicia siempre con Windows, en segundo plano y con la barra flotante a la vista (sin abrir la ventana). Si alguien lo desactiva en «Aplicaciones de inicio», se vuelve a activar al abrir LumaCast. Los equipos receptores siguen iniciando como receptor.

### Inicio
- Nuevo orden: a la izquierda «Todo lo que necesitas, a un clic.» con el avatar grande debajo; a la derecha «LumaCast · Herramientas» con las herramientas.

## Cambios de 0.23.2

### Barra flotante: ¡a jugar!
- **No la sacudas:** si sacudes el avatar mientras lo arrastras, después de 2 segundos reclama con un globo («¡Suéltame!», «¡No me sacudas!»). Después de 3 segundos seguidos de sacudidas, al soltarlo queda mareado: parpadea, se tambalea y le giran estrellas. El círculo no cambia de tamaño mientras reclama (sin parpadeos ni saltos).
- **Lánzala contra un costado:** si la lanzas con fuerza hacia la izquierda o la derecha, vuela hasta el borde y queda pegada como un chicle, aplastada contra la pared y sin borde. Con un clic se despega y abre el menú.

### Barra flotante: menús
- **Clic izquierdo:** herramientas: Transmitir pantalla, Internet, Inicio (abre LumaCast en su pantalla de inicio) y VPN. **Clic derecho:** configuración (tema, actualizaciones, clima e «Ir a LumaCast»).
- **Moverla con el menú abierto:** el menú sigue abierto y se mueve junto al avatar; solo se cierra con otro clic. Un clic sostenido no lo cierra.
- **Ayuda al pasar el mouse:** dos etiquetas blancas, «Herramientas · Clic izquierdo» y «Más opciones · Clic derecho», sin parpadeos. La latencia y la velocidad ya no van ahí: están en Internet y conexiones.
- **Burbujas siempre separadas y enteras,** también junto a los bordes de la pantalla.
- **Borde solo cuando hace falta:** el avatar lleva un brillo sutil únicamente sobre fondos con mucho detalle, donde cuesta encontrarlo.

### En desarrollo
- **Conexión remota:** nueva herramienta en Inicio para ver y controlar otro equipo, como AnyDesk o RustDesk (todavía no funciona).
- **Transmitir pantalla:** su configuración (rol, IP del receptor y calidad) queda como parte de Transmitir pantalla: en su tuerca y en la tuerca de Inicio.
- **Herramientas nuevas en vista previa:** Carpetas de red, Test de internet, Reparador de impresoras, OneDrive y autoguardado, Captura de pantalla, Buscador de archivos en red y Asistente IA. Cada una muestra qué hará y qué falta para activarla; todavía no funcionan.

### Internet y conexiones (nueva)
- **Test de velocidad como Speedtest:** mide ping, variación, descarga y subida con los servidores de Cloudflare más cercanos, con un medidor en vivo.
- **Tu conexión:** muestra si estás por Wi-Fi, cable o VPN, tu proveedor de internet y tu comuna.
- **Calidad según tu plan:** eliges el plan contratado (por ejemplo, hogar o empresa de 100 Mb) y LumaCast califica la conexión como buena, media o mala.
- **Estabilidad en vivo:** cada 2 segundos mide internet y, con la VPN conectada, también el servidor de la VPN: promedio, variación, pérdida y cortes, con un gráfico.
- Se abre desde Inicio, el menú ☰ o la nueva burbuja «Internet» de la barra flotante (clic izquierdo).

### Clima
- **Al instante y sin claves:** la ventana del clima muestra enseguida la temperatura, la sensación térmica, la humedad, el viento y el índice UV de tu comuna. No hay que pegar nada (los datos vienen de Open-Meteo).
- **Cambiar la ubicación:** escribe tu comuna, ciudad o país y elígela de la lista; queda guardada en este equipo. «Usar mi ubicación» vuelve a la detección automática.
- La clave de OpenWeather pasa a «Avanzado» y es opcional.

### Menú ☰ y tuerca
- **Preferencias en el menú ☰:** tema, clima y actualizaciones están al final del menú lateral, en cualquier sección. El punto rojo de actualización disponible aparece en el botón ☰.
- **En desarrollo:** las herramientas nuevas (también Conexión remota) se agrupan en un desplegable dentro del menú lateral.
- **La tuerca configura cada módulo:** en Inicio ofrece Transmitir pantalla y VPN; en cada sección abre su propia configuración.
- **Transmitir pantalla sin botones repetidos:** se quitaron la tuerca y el ? de abajo; se usan los de arriba.
- **Volver en todas las secciones:** Transmitir pantalla y su configuración también tienen el botón Volver arriba.
- **«En desarrollo» con su propio desplazamiento:** la lista ya no empuja las Preferencias.
- **Ventanas pequeñas:** la barra con ☰, ? y la tuerca se mantiene compacta, y los botones Volver y Guardar quedan siempre a la vista.

### Barra flotante
- **Menú junto a los bordes:** si el avatar está en un costado de la pantalla, ya no se corre al centro; las burbujas se abren hacia el lado libre.

### Actualizaciones
- **Notas más claras:** esta ventana muestra los cambios ordenados por secciones, con un título por cambio.

### VPN (desde 0.23.0)
- **Conexión en un clic:** el botón «Conectar VPN» de TSG conecta FortiClient en segundo plano, sin abrir su ventana.
- **Carga con porcentaje:** el avatar trabaja con una llave mientras conecta o desconecta.
- **Datos de la conexión:** IP, usuario, duración y bytes recibidos y enviados.
- **Burbuja VPN:** conecta y desconecta desde la barra flotante, con su propio porcentaje.

### LumaCast
- **Barra superior nueva:** menú ☰ con las herramientas, buscador (próximamente), ayuda (?) y tuerca de cada sección.

## Cambios de 0.23.1

- Barra flotante: se puede arrastrar también con el menú de burbujas abierto; al empezar a moverla las burbujas se cierran y queda el círculo con el avatar.
- Arrastre más continuo: cada movimiento va sincronizado con los cuadros de la pantalla (requestAnimationFrame) y el temporizador de respaldo solo actúa si los cuadros se detienen, así la ventana no se mueve dos veces en el mismo cuadro.
- Modo flotante: fuera de la barra de tareas la barra muestra solo el avatar en su círculo (sin red ni clima a los costados). Con un clic se despliegan las burbujas a su alrededor; sobre la barra de tareas vuelve a verse completa.
- El avatar sigue al mouse con la mirada y parpadea de vez en cuando (a veces doble), en la barra flotante y en el menú principal.
- Nuevo avatar **Nexo**: una inteligencia artificial para empresas, esfera de luz dorada con órbitas que giran, malla de globo, circuitos y un visor con ojos que miran al mouse y una onda de voz. Admite los 6 colores.
- Nueva herramienta **VPN** con **FortiClient VPN** (la VPN obligatoria de la empresa, versión gratuita). Al pulsar el avatar flotante, el menú se abre sin saltos y las burbujas brotan en abanico una tras otra; el avatar tiene un resplandor tenue para encontrarlo en la pantalla. La burbuja «Ventana» de la barra flotante ahora es «VPN», y el menú principal tiene el acceso.
  - **Tres formas de conectar (para probar cuál funciona mejor):** la primera vez LumaCast pide usuario y contraseña y los guarda cifrados en el equipo (DPAPI); antes de conectar revisa que la huella del certificado del firewall sea la que confirmó Soporte TI.
    1. **Servicio de FortiClient:** el comando oficial `FortiVPN.exe --cli` (FortiClient 7.4.6 o superior), sin abrir FortiClient.
    2. **FortiClient automático:** LumaCast abre FortiClient en segundo plano y fuera de la pantalla, escribe el usuario y la contraseña (por la entrada estándar del script, nunca en la línea de comandos), pulsa «Conectar» y acepta la advertencia de certificado (`src/native/forticlient-auto.ps1`).
    3. **OpenConnect:** el servicio de Windows «LumaCast VPN» (OpenConnect 9.21 incluido) crea el túnel con el certificado fijado. Se instala con el instalador de LumaCast o desde la tuerca.
  - **Tuerca (Soporte TI):** nombre, servidor y puerto, y «Leer certificado», que muestra la huella (`pin-sha256`) del certificado del firewall para confirmarla. «Guardar y aplicar en FortiClient» crea o actualiza la conexión en FortiClient (registro de Windows, permiso de administrador una vez) sin advertencia de certificado (`ServerCert=0`), para que no pregunte a los usuarios. A cambio, LumaCast comprueba esa huella antes de cada conexión y no abre FortiClient si el certificado cambió. Los datos se guardan solo en el equipo (`vpn.json`), nunca en el código. Si FortiClient ya tiene una conexión, la tuerca propone su nombre y servidor. «Olvidar usuario» borra las credenciales guardadas.
  - **FortiClient junto con LumaCast:** si falta, el instalador de LumaCast lo descarga del enlace oficial de Fortinet (`links.fortinet.com/forticlient/win/vpnagent`), comprueba que esté firmado por Fortinet, Inc. y lo instala sin ventanas. Windows pide permiso de administrador una vez. Si no se pudo, el panel VPN ofrece «Instalar FortiClient VPN». En la tuerca, «Buscar actualización» compara con la versión oficial y «Actualizar» reinstala la nueva conservando las conexiones. Script compartido: `src/native/forticlient-setup.ps1` (modos `status`, `latest`, `install` y `update`).

## Cambios de 0.22.0

- El clima de la barra flotante ahora viene de OpenWeather (API «Current weather», plan gratuito) en lugar de Meteored. El plan gratuito de Meteored permite solo 50 consultas al día y 10 lugares al mes por clave, lo que no alcanza para muchos equipos; OpenWeather permite 60 por minuto y 1.000.000 al mes por clave.
- Consulta directa con la latitud y longitud de cada equipo (sin buscar la comuna por nombre), en grados Celsius y con la descripción en español. La comuna sigue viniendo de la geocodificación inversa.
- Cada equipo renueva el clima como máximo cada 10 minutos y solo mientras la barra flotante está visible, con un tope de 300 consultas al día por equipo para que una falla no gaste el cupo de la clave. Con 50 equipos todo el día son unas 216.000 consultas al mes. Tras un error espera 5 minutos (30 si la clave fue rechazada: una clave nueva puede tardar hasta 2 horas en activarse) y mientras tanto muestra el último dato de menos de 1 hora.
- La clave se pega en **Configuración → Clima** (home.openweathermap.org → API keys). Se guarda cifrada con Windows en cada equipo y nunca está en el código ni en el instalador. Sin clave se usa Open-Meteo.
- Atribución del plan gratuito: «Weather data provided by OpenWeather» al abrir las herramientas de la barra y en la ventana Clima, con enlace a la ciudad en openweathermap.org. La barra muestra «Comuna · OpenWeather».
- Al actualizar se borran la clave y la caché de Meteored que hubiera guardado la versión anterior.

## Cambios de 0.21.1

- Arrastre fluido de la barra flotante. La lectura del fondo (para adaptar colores) capturaba la pantalla entera desde el proceso principal y lo detenía cerca de un segundo cada vez: el círculo se trababa y luego saltaba. Ahora la lectura la hace un proceso aparte que copia solo el rectángulo de la barra (5 a 15 ms) y el círculo se mueve una vez por cuadro de la pantalla. Medido en un equipo con escalado de 125 %: de 39 a unos 250-320 movimientos en 2,5 s y sin pausas de más de 40 ms (antes, de casi 1 s).
- Ubicación arriba corregida: el menú fijado arriba medía 1 px de más con el escalado de Windows y la posición guardada no coincidía con la real en los extremos. Las posiciones finales se ajustan a la rejilla de píxeles (cada 4 DIP a 125 %), el menú queda a 4 px del borde con su alto exacto y se guarda la posición que se ve.
- Clima de Meteored ajustado a los límites del plan gratuito que muestra el panel: además de 50 consultas al día, 10 lugares distintos al mes por clave (LumaCast usa como máximo 8; un lugar nuevo por encima usa Open-Meteo). En **Configuración → Clima** se indica cuántos equipos usan la misma clave (1 a 6): el límite diario se reparte entre ellos y el pronóstico se renueva con menos frecuencia (por ejemplo, 2 equipos: 22 consultas y cada 76 minutos).

## Cambios de 0.21.0

- Clima de Meteored en la barra flotante, con su API oficial (plan gratuito). Se activa en **Configuración → Clima** pegando la clave que entrega dashboard.meteored.com (API → API Key). Sin clave, todo sigue funcionando con Open-Meteo.
- Límite de consultas: el plan gratuito permite 50 al día por clave; LumaCast usa como máximo 45 en cualquier ventana de 24 horas. Una consulta trae el pronóstico hora a hora de todo el día, así que entre consultas la hora actual se toma de lo ya descargado. El pronóstico se renueva cada 45 minutos solo mientras la barra flotante está visible (unas 32 consultas en un día completo), y la comuna se busca una vez y se recuerda 14 días. El conteo se guarda en el equipo y sobrevive a reinicios. Tras un error se espera 15 minutos antes de reintentar (60 si la clave fue rechazada). Si se agotan las consultas, se sigue mostrando el último pronóstico de Meteored mientras cubra la hora actual y, si no, Open-Meteo.
- La clave nunca está en el código ni en el instalador (los términos de Meteored lo prohíben y el repositorio es público): cada equipo guarda la suya cifrada con Windows (DPAPI) en su carpeta de datos, y la ventana de LumaCast no puede volver a leerla.
- Atribución de Meteored, que exigen sus términos: la barra muestra «Comuna · Meteored»; al abrir las herramientas aparece «Clima: Powered by Meteored», que abre el pronóstico de la comuna en meteored.cl. La ventana Clima también lleva el enlace.
- Más detalle del clima: al pasar el mouse sobre el clima de la barra se ven la sensación térmica, la humedad, el viento, la probabilidad de lluvia y la fuente de los datos.

## Cambios de 0.20.0

- Nuevo avatar Ónix: un pingüino hecho de lava negra de lámpara, sobrio y pensado para empresa, con visor oscuro, ojos serenos, auricular con luz, pico plateado y cuello de camisa con corbata. El color elegido cambia solo el acento (luz, ojos, contorno y corbata). Está en el editor del inicio y en la barra flotante.
- Nuevo diseño de la barra flotante: a la izquierda la red en vivo (bajada y subida en MB/s, latencia y un punto verde que late), al centro el avatar pequeño en su círculo y a la derecha el clima actual con la comuna. Las burbujas se despliegan desde el avatar.
- Clima más al día: se actualiza cada 5 minutos (antes 15) y muestra la comuna exacta (por ejemplo, Providencia o Maipú en lugar de «Santiago de Chile»).
- Avatar del inicio más pequeño (hasta 176 px, antes 236).
- Barra flotante más pequeña: 320 × 40 px (antes 360 × 44), burbujas, círculo de arrastre (52 px, antes 76) y menú fijado arriba (840 × 48, antes 960 × 60) más compactos.
- Se puede dejar la barra abajo por completo: al soltarla sobre la barra de tareas queda entera dentro de ella (se usa la posición del cursor, no la del círculo).
- Fondo adaptativo en tiempo real: cada segundo se mira lo que hay detrás de la barra (ella misma no aparece en esa captura). Sobre un fondo oscuro y parejo queda sin fondo y con letras claras; sobre uno claro, sin fondo y con letras oscuras; sobre un fondo con detalle o intermedio, con un fondo oscuro al 70 % y letras claras. También se adapta el menú fijado arriba y el círculo al arrastrar.

## Cambios de 0.19.0

- Selector de transmisión ordenado: título con una tuerca a la derecha, pestañas con íconos (App o ventana primero y abierta por defecto, luego Pantalla completa y Segunda pantalla) y un botón de refrescar con ícono al costado, vistas previas más grandes y una barra inferior que separa la elección y el audio (izquierda) de los botones (derecha, con «Transmitir selección» al final).
- La tuerca abre un modal con la configuración de la conexión (rol, IP del receptor, calidad e inicio con Windows). Al guardar sigues en el selector; si cambias el equipo a receptor, pasa a la pantalla del receptor. Se cierra con Cancelar, la X, Escape o un clic fuera.
- Configuración · Conexión remota sin el título «Conexión»: los campos se agrupan en tarjetas (rol como dos opciones grandes, IP con su ayuda, calidad e inicio con Windows), los botones quedan a la derecha y el cuadro «Receptor configurado · Conexión directa» pasa al final de la página.
- Botón «?» junto a la tuerca: abre una ayuda con lo que se comparte en cada pestaña (resalta la elegida), el audio del equipo y consejos. Esa información ya no ocupa espacio en el selector.
- Brote ya no tiene orejas, en el inicio, en el editor y en la barra flotante.
- Barra flotante: al mantener el clic y moverla se vuelve un círculo con el avatar que sigue al cursor, se inclina y se estira con el movimiento. Al soltarla en la parte superior se despliega el menú horizontal centrado donde se soltó (se puede volver a arrastrar a cualquier punto del borde, incluidos los extremos); en otro lugar vuelve a ser la barra.
- Corregido: con el escalado de Windows (125 %, 150 %) la barra se alargaba sola al moverla. Ahora mantiene su tamaño.
- La barra flotante emerge con una animación al minimizar LumaCast y se vuelve a crear sola si su vista deja de responder, para que no quede invisible.

## Cambios de 0.18.1

- El lápiz para editar el avatar aparece solo al pasar el mouse sobre el círculo, con una pequeña animación y un brillo cian en el borde. Con el teclado (Tab) y mientras el editor está abierto también se muestra.

## Cambios de 0.18.0

- Editor de avatar: el lápiz sobre el círculo del inicio abre «Tu asistente». Ahí eliges el personaje (Pingüino o Brote, un robot redondo con un brote de hojas sobre la cabeza, pantalla negra con ojos que brillan y audífonos plateados) y su color: Lava, Océano, Bosque, Uva, Sol o Grafito. Cada personaje recuerda su color y la elección se guarda.
- Brote está animado: flota, el brote se mece, las hojas se agitan, los ojos parpadean y miran a los lados, y los aros de los audífonos laten.
- El avatar y el color elegidos aparecen también en el icono redondo de la barra flotante, que se actualiza al instante.

## Cambios de 0.17.0

- Actualizaciones casi inmediatas: LumaCast consulta GitHub cada minuto (antes cada 30) y también al volver de suspensión, al desbloquear Windows, al abrir la ventana o al mostrar la barra flotante. Si no hay conexión, reintenta a los 20 segundos. El punto rojo aparece en cuanto se publica la versión. Ojo: solo hay actualización cuando cambia la versión en `package.json` y GitHub Actions termina de publicar la Release (unos 2 a 3 minutos); un merge o un push sin cambio de versión no genera actualización.
- Barra flotante con el pingüino asistente en el icono redondo. Mientras la arrastras se emociona: entrecierra los ojos (> <), aletea, rebota, se inclina hacia donde la mueves y la lava se agita. Al soltarla da un pequeño rebote.
- Menú horizontal arriba: al acercar la barra al borde superior aparece «Suelta para fijar el menú arriba». Al soltarla se despliega como menú horizontal con red, clima y todas las herramientas en fila (Transmitir, Ventana, Menú, Tema y Actualización). Al final hay un cuadro con un botón de puntos (sin acción por ahora) y Editar. La posición fijada se recuerda; al arrastrar el pingüino vuelve a ser la barra compacta.
- Editar: activa el modo edición, en el que las herramientas tiemblan y aparece el espacio «Añadir» para las próximas herramientas. «Listo» o Escape lo cierran.

## Cambios de 0.16.1

- Nueva mascota en el inicio: un pingüino asistente redondo, como una burbuja de vidrio con lava naranja, magenta y morada que se mueve adentro. Tiene visor negro con ojos cian sonrientes que brillan, pico naranja, aletas y audífonos con micrófono iluminado. Flota, parpadea y agita las aletas, sobre un círculo con borde cian: oscuro en el tema oscuro y claro en el tema claro. Con «reducir movimiento» de Windows queda quieto.

## Cambios de 0.16.0

- Pingüino de cuerpo entero hecho de lava negra en un círculo blanco (reemplazado por la mascota en 0.16.1).
- Nuevo menú principal: LumaCast pasa a ser un conjunto de herramientas. Transmitir pantalla es la primera herramienta (destacada) y hay accesos directos a Conexión, Tema claro / oscuro, Actualización (con el mismo punto rojo de aviso) y Barra flotante.
- El inicio queda limpio: el estado del receptor y las indicaciones para transmitir pasan a Configuración > Conexión. El recuadro de estado del inicio solo aparece si hay un error.

## Cambios de 0.15.2

- Aviso de actualización: cuando hay una versión nueva en GitHub aparece un punto rojo en Configuración, en la opción de actualización y en la barra flotante, y la opción dice «Actualización disponible» (con la versión lista para instalar). Sin versión nueva dice «Buscar actualización».
- La app revisa GitHub sola al iniciar y luego cada 30 minutos, también mientras está en la barra flotante. Solo avisa: nunca instala sin confirmar.

## Cambios de 0.15.1

- La barra flotante se puede mover: mantén el clic sobre ella y arrástrala a cualquier lugar de la pantalla. La posición se recuerda; si queda cerca del borde superior, las burbujas se abren hacia abajo. En el icono junto al reloj, «Restablecer posición de la barra» la devuelve a la barra de tareas.
- Doble clic sobre la barra flotante abre el menú principal de LumaCast.
- La X ya no cierra LumaCast: la app sigue funcionando en la barra flotante (también en el receptor). Para cerrarla de verdad: iconos ocultos junto al reloj > clic derecho en LumaCast > Cerrar LumaCast.

## Cambios de 0.15.0

- **Barra flotante**: al minimizar, LumaCast se convierte en una barra sobre la esquina izquierda de la barra de tareas de Windows. Muestra en vivo la red (latencia en ms hacia el receptor, o hacia el router si el receptor no responde; velocidad de bajada y subida en MB/s; señal Wi-Fi o cable) y el clima actual según la ubicación de Windows (si está desactivada, ubicación aproximada por la red, marcada «aprox.»).
- Al pulsar la barra se despliega un menú de burbujas animado: Transmitir / Detener, Ventana (cambiar lo que se transmite), Menú (abre LumaCast), Tema claro / oscuro (sincronizado con la app) y Actualizar (con aviso de versión nueva). Se cierra con Escape, con clic fuera o al elegir una opción.
- La barra no aparece en la pantalla transmitida y no ocupa lugar en la barra de tareas. Los datos de red y clima solo se consultan mientras la barra está visible (clima cada 15 minutos).

## Cambios de 0.14.1

- El botón **Configuración** abre un menú con: un interruptor de tema tipo píldora (perilla deslizante, sol en claro y luna en oscuro) cuya etiqueta indica el tema al que se cambiará (**Tema claro** con el oscuro predeterminado), **Conexión** (rol, IP, calidad e inicio con Windows) y **Buscar actualizaciones**. El tema se aplica al instante con transición suave y se recuerda en cada equipo. Se usa también con teclado (flechas, Esc).
- El botón Actualizar de la barra superior pasó al menú. Si hay una versión nueva, Configuración muestra un punto de aviso y el menú indica la versión disponible.
- Publicación automática con GitHub Actions al subir una versión nueva, y consulta de latest.json para no depender del límite de la API de GitHub.

## Cambios de 0.14.0

- Botón **Actualizar** (desde 0.14.1, en el menú Configuración). Consulta la última Release publicada en GitHub (josemedina1/Lumacast) y pide confirmación en un modal. Al confirmar, descarga el instalador, comprueba SHA-256 y CRC, lo instala en silencio (por usuario, sin administrador) y vuelve a abrir LumaCast. Los ajustes se conservan.
- Al iniciar, una consulta discreta marca el botón como **Actualizar a X.Y.Z** si hay versión nueva. Nunca se instala sin confirmar.
- No se puede actualizar durante una transmisión.

## Cambios de 0.13.1

- **Corrección:** las ventanas minimizadas no aparecían porque Windows bloquea la ejecución de scripts .ps1 con su directiva predeterminada. El consultor de ventanas ahora se ejecuta como bloque de comandos, sin cambiar la directiva.
- El consultor se inicia al abrir el emisor; el selector muestra al instante la última lista y la actualiza; la lista se precarga durante la transmisión para Cambiar pestaña.
- El receptor pasa a video compatible en unos 2,5 s si WebRTC no conecta (antes 8 s).
- WebRTC arranca con bitrate alto en la red local (imagen nítida desde el primer segundo). Equilibrada prioriza nitidez de texto; Fluidez prioriza movimiento.
- Video compatible: fotograma clave periódico cada 10 s en lugar de 2 s, sin picos de datos en Wi-Fi.
- Mantiene el protocolo v6.

## Cambios de 0.13.0

- Las ventanas minimizadas aparecen en **App o ventana** con una etiqueta y sin miniatura cuando Windows no permite obtenerla. La lista se complementa con UI Automation de Windows mediante un proceso PowerShell oculto; no restaura ventanas al enumerar ni al marcar una tarjeta.
- Solo al confirmar Transmitir selección o Cambiar a esta selección se restaura la ventana elegida para que Windows entregue imagen. No se transmite el escritorio como alternativa. Si la nueva fuente se cerró, se conserva la anterior.
- Se validan identificador de ventana y proceso; se reconocen los distintos sufijos de identificador que devuelve Electron para el mismo HWND. Consultar o cancelar la selección mantiene minimizadas las ventanas.
- Esta actualización mantiene el protocolo v6 y solo requiere actualizar el emisor.


- Indicador flotante **Transmitiendo** en el emisor: 156x36 unidades lógicas, punto rojo, sobre la esquina inferior derecha del área útil del monitor principal. Permanece al minimizar la app y no recibe foco ni clics. Solo aparece después de capturar una fuente y se elimina al detener, desconectar, recargar, cerrar o perder el renderer.
- Se excluye del selector y se solicita protección de captura de Windows. Se reposiciona si cambian los monitores o el escalado. Esta entrega mantiene el protocolo v6 de 0.11; el indicador solo requiere actualizar el emisor.

- Audio del equipo estéreo a 48 kHz, con compresión Opus a 96 kbps y alternativa PCM si no hay codificador Opus. Comparte el canal local cifrado con la imagen y funciona tanto con WebRTC como con video compatible.
- Casilla **Compartir audio del equipo** antes de transmitir. **Silenciar audio / Activar audio** durante la sesión; cambiar de ventana conserva la pista de sonido. Detener libera todas las capturas.
- El audio es global del equipo, incluso al elegir una ventana: puede incluir otras aplicaciones y notificaciones. No se captura el micrófono. La captura de Windows solicita dos canales y desactiva cancelación de eco, control automático de ganancia y reducción de ruido para no aplicar filtros de voz a la música.
- Para audio se necesita como mínimo 0.11.0 en ambos equipos: el protocolo usa v6 para reconocer audio cifrado y rechazar conexiones de versiones antiguas.


- Créditos de video compatibles adaptados al tiempo de respuesta: evita que un ACK de Wi-Fi limite el envío a cada dos imágenes. Límite de cuatro, sin cola ilimitada ni aumento de bitrate.
- Preferencia de H.264 baseline en WebRTC, conservando los demás codecs como alternativas.

- Espera de video con iconos de notebook, silueta de pingüino dentro de la nube y PC de escritorio: línea punteada que conecta los iconos, fondo negro y **Conectando** en negrita. Animación local de dos segundos y pausa de 0,1 segundos; sin GSAP ni conexión a Internet. Se oculta al llegar imagen, pausa cuando está oculta y respeta movimiento reducido.

- Ventana inicial ajustada al área útil de Windows, respetando el escalado de pantalla. Se adapta al moverla a una pantalla de menor tamaño.
- Diseño compacto según anchura y altura; sin desplazamiento vertical de toda la aplicación. Los controles de transmisión permanecen visibles. El listado de fuentes tiene desplazamiento propio cuando hay muchas ventanas.
- Se eliminó por completo **Pestaña web por URL**, incluida su ventana de navegación, IPC y API de precarga.
- **Cambiar pestaña** abre el selector durante la transmisión. Puedes elegir otra pantalla o ventana sin desconectar al receptor. En Chrome/Edge, una pestaña se puede separar en una ventana y elegirla en App o ventana.

## Actualizar

Cierra la versión anterior. Si está en la bandeja, clic derecho en su icono > Cerrar LumaCast. Abre LumaCast-0.14.1-Instalador.exe. El acceso directo y la barra superior deben identificar LumaCast 0.14.1. Los ajustes existentes se conservan.

En el primer inicio, elige el rol:

- **Receptor** en el PC por cable. Su IP fija predeterminada es 192.168.130.14 y se configura en Windows. La app recibe automáticamente sin pedir aceptación.
- **Emisor** en los notebooks por Wi-Fi. La IP de destino viene precargada; cambia solo esa dirección si corresponde. El notebook puede tener IP dinámica.

Configuración permite modificar rol, IP, calidad e inicio automático. La dirección no aparece en la pantalla de espera del receptor.

## Transmitir y cambiar contenido

1. Pulsa Transmitir pantalla.
2. Elige Pantalla completa, App o ventana, o una Segunda pantalla que Windows ya reconozca.
3. Selecciona una miniatura y confirma con Transmitir selección. Cancelar no transmite nada.
4. Durante el envío, pulsa **Cambiar pestaña**, elige la nueva fuente y confirma **Cambiar a esta selección**. La anterior continúa hasta confirmar.
5. Cancelar conserva lo que ya se comparte. Si la fuente nueva se cerró o no puede capturarse, la app mantiene la anterior y muestra el problema. Detener transmisión finaliza la sesión incluso desde el selector.

El cambio mantiene la conexión: WebRTC usa replaceTrack y el modo compatible sigue sobre el mismo canal cifrado. Cuando cambia la resolución o la relación de aspecto, el encoder compatible reconfigura su salida y genera un fotograma clave. Las pistas anteriores se detienen tras completar el cambio. No se cambia automáticamente a la pantalla completa si una ventana deja de existir.

Pantalla completa incluye todas las aplicaciones y notificaciones visibles. Puedes elegir una ventana minimizada: al confirmar se restaurará automáticamente para poder capturarla. Durante la transmisión, mantenla abierta y restaurada; algunas aplicaciones dejan de dibujar al minimizarse. El selector de ventanas no enumera pestañas internas de otros navegadores. El botón Cambiar pestaña permite cambiar la fuente compartida; el cambio de pestaña dentro de una misma ventana de navegador también se refleja en la ventana que se está capturando.

## Bandeja e inicio automático

En el receptor, activa Iniciar con Windows en la bandeja de iconos. Al iniciar sesión queda oculto y disponible. La primera configuración siempre se muestra si aún no hay rol guardado.

- Al llegar una transmisión aparece la imagen a pantalla completa; si estaba funcionando desde la bandeja, vuelve a ocultarse cuando termina.
- X y minimizar en el receptor ocultan la ventana sin detener la recepción.
- Doble clic en el icono o clic derecho > Abrir LumaCast muestra la ventana.
- Clic derecho > Cerrar LumaCast cierra la app de verdad. La X de la ventana solo la deja en la barra flotante.
- Cerrar el notebook emisor termina la captura y cierra la app.

El inicio registrado incluye --receiver --background. Si existe un acceso manual añadido antes en shell:startup, evita duplicar ambos métodos; el acceso manual debe usar esos parámetros si también quieres un inicio oculto.

## Calidad y red

| Perfil | Objetivo | Adaptación compatible |
| --- | --- | --- |
| Equilibrada | Hasta Full HD, 30 fps, 6 Mbps | 1600x900 / 4,5 Mbps y 1280x720 / 3 Mbps |
| Nitidez | Hasta Full HD, 30 fps, 8 Mbps | Conserva resolución y reduce bitrate a 6 o 4,5 Mbps |
| Fluidez | Hasta HD, 30 fps | 960x540 o 640x360, menor carga |

WebRTC es la primera opción. Si no entrega imagen, se usa H.264 en tiempo real sobre el canal local cifrado; VP8 y finalmente JPEG son alternativas. El modo compatible conserva entre dos y cuatro fotogramas pendientes según la respuesta del receptor, con límite duro de cuatro. No acumula capturas mientras está sin créditos. WebRTC da preferencia a H.264 baseline compatible y solicita un búfer de reproducción mínimo. Son objetivos sujetos a la red y al hardware, sin garantía de latencia cero ni compresión sin pérdida.

Receptor por Ethernet y emisores por Wi-Fi en una LAN privada de confianza. TCP 47831 para negociación y video compatible; WebRTC usa también puertos negociados. No hay nube, STUN, TURN, grabación ni telemetría. El audio Opus añade aproximadamente 96 kbps de contenido, más cabeceras; la alternativa PCM estéreo usa aproximadamente 1,54 Mbps. AES-256-GCM con claves efímeras ECDH/HKDF protege el video compatible; la negociación no autentica identidades ni utiliza TLS. La app no cambia reglas del firewall ni políticas de seguridad.

## Extender el escritorio

Esta versión solo permite compartir pantallas secundarias que Windows ya reconoce. No crea un monitor virtual. Extender un notebook de una sola pantalla requiere un controlador virtual compatible, no incluido. Compartir una ventana permite limitar qué se muestra sin crear otro monitor.

## Actualizaciones automáticas

Los equipos no necesitan cuenta ni acceso a GitHub ni descargar instaladores. En LumaCast 0.14.0 o superior, Configuración > Buscar actualizaciones consulta GitHub de forma anónima, pide confirmación, descarga el instalador, comprueba SHA-256 y CRC, lo instala en silencio y vuelve a abrir la app con los ajustes intactos.

La app lee primero latest.json de la última Release (descarga normal, sin el límite de 60 consultas por hora por IP de la API anónima de GitHub, útil cuando muchos equipos comparten la salida a Internet). Si no existe, usa la API como respaldo.

Red necesaria en cada equipo: HTTPS saliente a github.com, objects.githubusercontent.com y release-assets.githubusercontent.com (descargas) y api.github.com (respaldo). Se respeta el proxy configurado en Windows.

### Publicar una versión (automático)

1. Sube la versión en package.json (por ejemplo 0.14.2) y describe los cambios en «Cambios de esta entrega» del README.
2. Haz push a main o cambios-test.
3. GitHub Actions (.github/workflows/release.yml) compila el instalador en Windows, ejecuta las pruebas, lo verifica y publica la Release v0.14.2 con el instalador, su .sha256 y latest.json. Si la versión ya está publicada, no hace nada. También se puede lanzar a mano desde la pestaña Actions.

Toda Release publicada llega a todos los equipos: sube la versión solo cuando el cambio esté listo para usarse. Los equipos con versiones anteriores a 0.14.0 no tienen el botón y deben instalar una vez manualmente.

Para preparar los mismos archivos en local: npm run dist y luego node scripts/release-assets.cjs.

## Vista web de la interfaz

Para revisar el diseño desde un navegador, sin Electron: node scripts/preview-server.cjs y abre http://localhost:5178. Usa una API simulada (scripts/preview-mock.js): se pueden recorrer inicio, selector, menú Configuración, Conexión y el modal de actualización (?actualizacion=1), y ver el receptor con ?rol=receptor. No transmite; la transmisión requiere la app de escritorio. Estos archivos no se incluyen en el instalador.

## Desarrollo y validación

Node.js 24, Windows x64. Las pruebas que abren receptores usan TCP 47831: ejecutarlas secuencialmente.

~~~powershell
npm ci
npm start
npm test
node test/layout-desktop.cjs
node test/source-switch-desktop.cjs
node test/source-switch-desktop.cjs --no-ice
node test/configuration-desktop.cjs
node test/background-desktop.cjs
node test/update-desktop.cjs
node test/appearance-desktop.cjs
node test/widget-desktop.cjs
node test/home-desktop.cjs
npm run test:desktop
npm run dist
~~~

La documentación de entrega está en VALIDACION.md. Las pruebas usan perfiles temporales, loopback y contenido sintético de ventanas propias, sin registrar inicio automático ni modificar Windows.


