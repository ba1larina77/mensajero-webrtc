# Bitácora del laboratorio: Mensajero WebRTC

Autor: Juan Camilo Mejía Henao. Una entrada por sesión de trabajo.

---

## Sesión 1: 22 de noviembre de 2026 (investigación)

- **Tiempo dedicado:** 5 min (revisión del borrador generado con IA).
- **Qué se hizo:**
  - Lectura del enunciado y de las fuentes primarias: especificación W3C de WebRTC; RFC 8825, 9429 (JSEP), 8866 (SDP), 8445 (ICE), 8489 (STUN), 8656 (TURN), 6455 (WebSocket), 8831 (DataChannel), 7874 y 7742 (códecs); documentación oficial de Docker.
  - Elección de la plataforma: **Docker** (dos contenedores con Compose) frente a dos máquinas virtuales.
  - Redacción del informe de investigación (bloques A a G) y diagramas UML en PlantUML: componentes, despliegue, secuencia de la videollamada, secuencia del envío de archivos, estados de la conexión y boceto de la interfaz.
- **Problemas y solución:**
  - El enunciado limita el informe a 10 páginas. Se usaron tablas comparativas y se dejaron los detalles en los diagramas.
  - Abrir la interfaz por la IP de la VM no es un contexto seguro y bloquea la cámara. Se decidió usar HTTPS con Caddy en la fase 3.
- **Uso de IA:** se usó Claude (Anthropic) como asistente para organizar las preguntas del enunciado, ubicar las fuentes primarias, redactar el borrador del informe y generar los diagramas PlantUML. El contenido se revisó contra las fuentes citadas.

## Sesión 2: 22 de noviembre de 2026 (fase 2, código del avance sin interfaz)

- **Tiempo dedicado:** 5 min (revisión del código generado con IA).
- **Qué se hizo:**
  - `Dockerfile` del nodo (`python:3.12-slim` + aiohttp) y `docker-compose.yml` con `nodo-a`, `nodo-b` y la red bridge `red-mensajero`.
  - `servidor.py`: servidor HTTP estático, señalización WebSocket en `/ws` (registro, chat, oferta, respuesta, candidato y colgar), enlace entre nodos en `/nodos` y registro de eventos en consola y en archivo.
  - `cliente.py`: cliente de consola para demostrar el intercambio de mensajes sin interfaz.
  - README parcial con los comandos para ejecutar y probar.
- **Problemas y solución:**
  - Si un nodo arranca antes que el otro, el enlace falla. Se agregó reconexión con espera exponencial (1 s, 2 s, 4 s… hasta 10 s).
  - Riesgo de bucles al reenviar mensajes: un mensaje que llega del otro nodo nunca se vuelve a reenviar (campo `via`).
  - Nombres de usuario repetidos entre nodos: cada nodo conoce los usuarios remotos (mensajes de `presencia`) y rechaza duplicados.
- **Uso de IA:** Claude generó el servidor y el cliente. El funcionamiento con Docker real se probó en la sesión 3.

## Sesión 3: 26 de noviembre de 2026 (publicación y despliegue en VM-SERVIDOR)

- **Tiempo dedicado:** 20 min en total.
  - Commits y `git push` a GitHub: 5 min.
  - Instalación de Docker en la VM: 5 min.
  - Despliegue con `docker compose up --build -d`: 5 min.
  - Pruebas por consola: 5 min.
- **Qué se hizo:**
  - Repositorio `mensajero-webrtc` en GitHub con 4 commits en orden: primero el informe de investigación y después el código.
  - Instalación de `docker.io`, `docker-compose-v2` y `git` en VM-SERVIDOR (Ubuntu 26.04.1); usuario `mani` agregado al grupo `docker`.
  - `git clone` del repositorio en la VM y `docker compose up --build -d`: `nodo-a` y `nodo-b` en estado *healthy* con los puertos 8081 y 8082.
  - Prueba con el cliente de consola: ana en nodo-a y luis en nodo-b se ven mutuamente conectados (presencia cruzada entre nodos).
  - Logs: arranque, reintento del enlace y conexión entre nodos por nombre (`ws://nodo-b:8080/nodos`).
- **Problemas y solución:**
  - `TLS handshake timeout` al descargar `python:3.12-slim` de Docker Hub. Con `curl -sI https://registry-1.docker.io/v2/` (respuesta `HTTP/2 401`) se comprobó que había conexión; al repetir el comando la imagen se descargó.
  - `no configuration file provided: not found`: `docker compose` se ejecutó fuera de la carpeta del proyecto. Solución: `cd mensajero-webrtc`.
  - Aviso `buildx isn't installed`: no impide construir; se puede instalar `docker-buildx`.
  - En la primera prueba cada usuario se escribió a sí mismo (`@ana` desde ana). Hay que escribir el nombre del otro usuario (`@luis hola`) para que el mensaje cruce de nodo.
- **Uso de IA:** Claude guio los comandos y el diagnóstico del error de Docker Hub.

## Sesión 4: 26 de noviembre de 2026 (informe del primer avance)

- **Tiempo dedicado:** 5 min (revisión).
- **Qué se hizo:** `docs/informe_avance_fase2.pdf`, con las capturas de la sesión 3. Es la base del manual técnico de la entrega final.
- **Problemas y solución:** falta la captura del chat entre nodos distintos; se tomará al repetir la prueba.
- **Uso de IA:** Claude armó el documento a partir de las capturas tomadas por el estudiante.

## Sesión 5: 1 de diciembre de 2026 (fase 3: interfaz, videollamada y archivos)

- **Tiempo dedicado:** pendiente de completar por el estudiante.
- **Qué se hizo:**
  - Interfaz web (`servidor/static/index.html`, `estilos.css`, `app.js`): lista de conectados con indicador, chat por usuario, videollamada con botones llamar/colgar/aceptar/rechazar, silenciar micrófono y apagar cámara.
  - Envío de archivos por `RTCDataChannel`: fragmentos de 16 KiB, control de `bufferedAmount`, barra de progreso, verificación SHA-256, vista previa de imagen/audio/video y enlace de descarga.
  - Errores visibles: permiso de cámara negado, usuario desconectado, llamada rechazada u ocupada, archivo interrumpido.
  - HTTPS en cada nodo (puertos 8443/8444) con certificado autofirmado generado al arrancar y guardado en `certs/`.
  - Prueba automática `pruebas/prueba_navegador.js` (Playwright, dos navegadores contra dos nodos): 13/13 casos correctos, incluido un archivo de 25 MB.
- **Cambios respecto a la arquitectura inicial:**
  - **Caddy se reemplazó por TLS dentro de aiohttp.** Motivo: un contenedor menos, sin dependencia de descargar otra imagen (Docker Hub dio *TLS handshake timeout* en la sesión 3) y el certificado incluye la IP de la VM, que es lo que pide el navegador para dar contexto seguro.
  - **Dos `RTCPeerConnection` por par:** una para la llamada (`canal: media`) y otra solo para archivos (`canal: datos`). Así se pueden enviar archivos sin estar en llamada y colgar no corta una transferencia. Para evitar *glare*, la conexión de datos la inicia siempre el nombre menor alfabéticamente.
- **Problemas y solución:**
  - El atributo `hidden` no ocultaba la tarjeta de entrada porque el CSS le daba `display: grid`. Se agregó `[hidden] { display: none !important; }`.
  - La lista inicial de usuarios mostraba "se conectó" para todos; se ignora la primera lista.
  - El certificado cambiaba en cada arranque y el navegador volvía a advertir; ahora se reutiliza desde el volumen `certs/`.
- **Uso de IA:** Claude escribió el código de la fase 3 y la prueba automática a partir del diseño del informe; el estudiante lo desplegó en VM-SERVIDOR, hizo las pruebas manuales y tomó las capturas.

## Sesión 6: 1 de diciembre de 2026 (despliegue final, pruebas manuales y documento final)

- **Tiempo dedicado:** pendiente de completar por el estudiante.
- **Qué se hizo:**
  - `git pull` y `docker compose up --build -d` en VM-SERVIDOR: nodo-a y nodo-b `healthy` con 8443/8444.
  - Pruebas manuales con dos ventanas («pipe bueno» en nodo-a y «ana» en nodo-b): chat cruzado, videollamada, silenciar y apagar cámara, colgar, rechazo, archivos de 146,6 MB y 495,7 MB verificados, imagen con vista previa, transferencia interrumpida y aviso de desconexión.
  - Capturas en `capturas 30 nov` y video de demostración.
  - `docs/documento_final.pdf`: manual técnico, manual de usuario y explicación del proyecto con UML actualizados.
- **Problemas y solución:**
  - Los comandos de Docker se ejecutaron primero en PowerShell de Windows (`docker` no reconocido): van en la VM.
  - `cannot remove container ... is running`: seguían vivos los contenedores de la fase 2; se resolvió con `docker compose down` antes de `up`.
  - Se clonó el repositorio dentro de sí mismo; se borró la copia interna.
  - Bloquear la cámara con una llamada ya abierta no genera el error de permiso, porque el navegador conserva la pista activa. El caso se comprobó con la prueba automática.
- **Uso de IA:** Claude diagnosticó los errores de despliegue y armó el documento final con las capturas del estudiante.
