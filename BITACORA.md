# Bitácora del laboratorio: Mensajero WebRTC

Autor: Juan Camilo Mejía Henao. Una entrada por sesión de trabajo.

---

## Sesión 1: 22 de noviembre de 2026 (investigación)

- **Tiempo dedicado:** _(completar, ej. 3 h)_
- **Qué se hizo:**
  - Lectura del enunciado y de las fuentes primarias: especificación W3C de WebRTC; RFC 8825, 9429 (JSEP), 8866 (SDP), 8445 (ICE), 8489 (STUN), 8656 (TURN), 6455 (WebSocket), 8831 (DataChannel), 7874 y 7742 (códecs); documentación oficial de Docker.
  - Elección de la plataforma: **Docker** (dos contenedores con Compose) frente a dos máquinas virtuales.
  - Redacción del informe de investigación (bloques A a G) y diagramas UML en PlantUML: componentes, despliegue, secuencia de la videollamada, secuencia del envío de archivos, estados de la conexión y boceto de la interfaz.
- **Problemas y solución:**
  - El enunciado limita el informe a 10 páginas. Se usaron tablas comparativas y se dejaron los detalles en los diagramas.
  - Abrir la interfaz por la IP de la VM no es un contexto seguro y bloquea la cámara. Se decidió usar HTTPS con Caddy en la fase 3.
- **Uso de IA:** se usó Claude (Anthropic) como asistente para organizar las preguntas del enunciado, ubicar las fuentes primarias, redactar un primer borrador del informe y generar los diagramas PlantUML. Todo el contenido se revisó y se contrastó con las fuentes citadas.

## Sesión 2: 22 de noviembre de 2026 (fase 2, avance sin interfaz)

- **Tiempo dedicado:** _(completar)_
- **Qué se hizo:**
  - `Dockerfile` del nodo (`python:3.12-slim` + aiohttp) y `docker-compose.yml` con `nodo-a`, `nodo-b` y la red bridge `red-mensajero`.
  - `servidor.py`: servidor HTTP estático, señalización WebSocket en `/ws` (registro, chat, oferta, respuesta, candidato y colgar), enlace entre nodos en `/nodos` y registro de eventos en consola y en archivo.
  - `cliente.py`: cliente de consola para demostrar el intercambio de mensajes sin interfaz.
  - README parcial con los comandos para ejecutar y probar.
- **Problemas y solución:**
  - Si un nodo arranca antes que el otro, el enlace falla. Se agregó reconexión con espera exponencial (1 s, 2 s, 4 s… hasta 10 s).
  - Riesgo de bucles al reenviar mensajes: un mensaje que llega del otro nodo nunca se vuelve a reenviar (campo `via`).
  - Nombres de usuario repetidos entre nodos: cada nodo conoce los usuarios remotos (mensajes de `presencia`) y rechaza duplicados.
- **Uso de IA:** Claude generó la primera versión del servidor y del cliente. Se revisó y se probó el funcionamiento: dos nodos, reconexión y mensajes en ambos sentidos visibles en los logs.

## Sesión 3: _(fecha)_

- **Tiempo dedicado:**
- **Qué se hizo:**
- **Problemas y solución:**
- **Uso de IA:**
