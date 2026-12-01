# Mensajero WebRTC en contenedores Docker

Laboratorio de Sistemas Distribuidos, UTP. Autor: **Juan Camilo Mejía Henao**.

Mensajero de dos nodos (contenedores Docker) conectados por una red propia. Cada nodo sirve la interfaz web por HTTPS y la señalización por WebSocket, y reenvía al otro nodo los mensajes dirigidos a usuarios conectados allá. El chat pasa por los servidores; la videollamada y los archivos viajan directo entre navegadores con WebRTC.

- **Informe de investigación:** [`docs/informe_investigacion.pdf`](docs/informe_investigacion.pdf)
- **Diagramas UML (fuente PlantUML):** [`docs/uml/`](docs/uml/)
- **Documento final (manual técnico, manual de usuario, explicación):** [`docs/documento_final.pdf`](docs/documento_final.pdf)
- **Bitácora:** [`BITACORA.md`](BITACORA.md)

> **Estado: Fase 3 completa.** Chat, videollamada con audio y video, silenciar/apagar cámara, archivos de cualquier tipo (probado con 25 MB) con barra de progreso y verificación SHA-256, y errores visibles.

## Requisitos

- Un equipo Linux con **Docker Engine** y el **plugin Compose v2**. Aquí se usa la VM Ubuntu Server `VM-SERVIDOR` (192.168.56.10). También sirve Docker Desktop en Windows o macOS.
- Acceso a Internet la primera vez, para descargar la imagen `python:3.12-slim`.

### Instalar Docker en Ubuntu (VM-SERVIDOR)

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-v2 git
sudo usermod -aG docker $USER      # usar docker sin sudo
exit                               # cerrar la sesión SSH y volver a entrar
docker compose version             # comprobar
```

Si esos paquetes no existen en tu versión de Ubuntu, usa el script oficial: `curl -fsSL https://get.docker.com | sudo sh`.

## Ejecutar

```bash
git clone https://github.com/ba1larina77/mensajero-webrtc.git
cd mensajero-webrtc
docker compose up --build -d       # construye la imagen y levanta nodo-a y nodo-b
docker compose ps                  # ambos deben aparecer "running (healthy)"
docker compose logs -f             # ver los logs de los dos nodos (Ctrl+C para salir)
```

Para detener todo: `docker compose down`.

Si la VM tiene otra IP, pásala para que quede en el certificado (borra antes la carpeta `certs/`):

```bash
rm -rf certs && HOST_IP=192.168.1.50 docker compose up --build -d
```

## Usar la interfaz web

1. En el equipo anfitrión abre **https://192.168.56.10:8443** (nodo A) en un navegador y **https://192.168.56.10:8444** (nodo B) en otro navegador o en una ventana de incógnito.
2. El navegador avisa que el certificado no es de confianza (es autofirmado). Elige *Configuración avanzada → Continuar*. Hay que aceptarlo **una vez por puerto**.
3. Entra con un nombre en cada pestaña (por ejemplo `ana` y `luis`). Cada uno ve al otro en **Conectados** con el punto verde.
4. **Chat:** elige al usuario en la lista y escribe abajo a la derecha.
5. **Archivos:** cuando aparezca *Canal de archivos listo*, pulsa **Adjuntar archivo**. Se ve la barra de progreso en los dos lados; al terminar, las imágenes, audios y videos se muestran ahí mismo y siempre hay un enlace para descargar.
6. **Videollamada:** pulsa **Llamar**; el otro ve *te está llamando* con **Aceptar** / **Rechazar**. Durante la llamada están **Silenciar micro**, **Apagar cámara** y **Colgar**. El navegador pide permiso de cámara y micrófono la primera vez.

Prueba automática con dos navegadores (en un equipo con Node.js y Playwright, con los nodos corriendo):

```bash
npm install playwright && npx playwright install chromium
URL_A=https://192.168.56.10:8443 URL_B=https://192.168.56.10:8444 node pruebas/prueba_navegador.js
```

## Probar desde la consola (sin interfaz)

Abre **dos terminales** en el equipo donde corre Docker. Cada una conecta un cliente de consola **dentro** de un nodo distinto:

```bash
# Terminal 1: usuario ana conectado al nodo-a
docker compose exec nodo-a python cliente.py ana

# Terminal 2: usuario luis conectado al nodo-b
docker compose exec nodo-b python cliente.py luis
```

Escribe `@luis hola` en la terminal de ana: el mensaje sale del nodo-a, viaja por la red Docker al nodo-b y aparece en la terminal de luis. Responde con `@ana hola` desde la terminal de luis. Otros comandos del cliente:

- `/usuarios`: lista los conectados en ambos nodos.
- `/salir`: desconecta al cliente.

Prueba automática en una sola línea (deja primero a luis conectado en la Terminal 2):

```bash
docker compose exec nodo-a python cliente.py ana --enviar luis "hola desde el nodo A"
```

Comprobar que los nodos se encuentran **por nombre** (DNS interno de Docker):

```bash
docker compose exec nodo-a getent hosts nodo-b
docker network inspect mensajero-webrtc_red-mensajero
```

Estado de cada nodo: `http://192.168.56.10:8081/salud` y `http://192.168.56.10:8082/salud`.

También se puede usar `wscat` desde otro equipo (requiere Node.js):

```bash
wscat -c ws://192.168.56.10:8081/ws
> {"tipo":"registro","usuario":"pedro"}
```

En los logs (`docker compose logs` o `logs/nodo-a.log` y `logs/nodo-b.log`) se ve cada evento: `CONEXION`, `PRESENCIA`, `REENVIO` (al otro nodo) y `ENTREGA`.

## Puertos

| Puerto en el anfitrión | Contenedor | Uso |
|---|---|---|
| **8443** | nodo-a:8443 | **HTTPS + WSS: interfaz web del nodo A** (usar esta) |
| **8444** | nodo-b:8443 | **HTTPS + WSS: interfaz web del nodo B** |
| 8081 | nodo-a:8080 | HTTP: `/salud` y cliente de consola (sin cámara, el navegador la bloquea) |
| 8082 | nodo-b:8080 | Lo mismo para el nodo B |
| (salida) | UDP efímeros | WebRTC entre navegadores; STUN `stun.l.google.com:19302` |
| (no se publica) | 8080 `/nodos` | Enlace WebSocket entre nodos, solo dentro de `red-mensajero` |

## Estructura

```
docker-compose.yml        dos servicios (nodo-a, nodo-b) y la red red-mensajero
servidor/Dockerfile       imagen de un nodo (python:3.12-slim + aiohttp)
servidor/servidor.py      HTTP/HTTPS estático + señalización WebSocket + enlace entre nodos + logs
servidor/cliente.py       cliente de consola para las pruebas sin interfaz
servidor/static/          interfaz web: index.html, estilos.css, app.js (WebRTC)
pruebas/                  prueba de extremo a extremo con dos navegadores (Playwright)
certs/, logs/             se crean al arrancar (no van al repositorio)
docs/                     informe de investigación y diagramas UML
BITACORA.md               registro de sesiones de trabajo
```

## Problemas conocidos

- **Advertencia de certificado:** es autofirmado. Hay que aceptarlo en 8443 y en 8444 por separado; si no, la página del otro puerto no carga.
- Si se abre la versión `http://` (8081/8082), el chat funciona pero el navegador bloquea cámara, micrófono y la verificación de archivos; la página lo avisa.
- Con un solo equipo y una sola cámara física, algunos navegadores no dejan usarla en dos pestañas a la vez. Usar dos navegadores distintos, o un segundo equipo en la misma red.
- Entre redes distintas con NAT simétrico la conexión directa puede fallar: el proyecto usa solo STUN, no tiene servidor TURN.
- Si un nodo arranca antes que el otro, el log muestra `no se pudo conectar ... reintento`. Es normal: el enlace reintenta con espera creciente.
- La llamada grupal y compartir pantalla (reto opcional) no están implementados.

## Video de demostración

Enlace: _pendiente: se agrega al subir el video_.
