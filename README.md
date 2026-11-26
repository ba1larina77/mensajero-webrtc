# Mensajero WebRTC en contenedores Docker

Laboratorio de Sistemas Distribuidos, UTP. Autor: **Juan Camilo Mejía Henao**.

Mensajero de dos nodos (contenedores Docker) conectados por una red propia. Cada nodo sirve la interfaz web y la señalización por WebSocket, y reenvía al otro nodo los mensajes dirigidos a usuarios conectados allá.

- **Informe de investigación:** [`docs/informe_investigacion.pdf`](docs/informe_investigacion.pdf)
- **Diagramas UML (fuente PlantUML):** [`docs/uml/`](docs/uml/)
- **Bitácora:** [`BITACORA.md`](BITACORA.md)

> **Estado: Fase 2, primer avance sin interfaz.** Los dos nodos arrancan con un solo comando, se encuentran por nombre e intercambian mensajes desde la consola. La interfaz web, la videollamada y los archivos corresponden a la fase 3.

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
git clone https://github.com/USUARIO/mensajero-webrtc.git
cd mensajero-webrtc
docker compose up --build -d       # construye la imagen y levanta nodo-a y nodo-b
docker compose ps                  # ambos deben aparecer "running (healthy)"
docker compose logs -f             # ver los logs de los dos nodos (Ctrl+C para salir)
```

Para detener todo: `docker compose down`.

## Probar el avance desde la consola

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

Estado de cada nodo desde el navegador del anfitrión: `http://192.168.56.10:8081/salud` y `http://192.168.56.10:8082/salud`.

También se puede usar `wscat` desde otro equipo (requiere Node.js):

```bash
wscat -c ws://192.168.56.10:8081/ws
> {"tipo":"registro","usuario":"pedro"}
```

En los logs (`docker compose logs` o `logs/nodo-a.log` y `logs/nodo-b.log`) se ve cada evento: `CONEXION`, `PRESENCIA`, `REENVIO` (al otro nodo) y `ENTREGA`.

## Puertos

| Puerto en el anfitrión | Contenedor | Uso |
|---|---|---|
| 8081 | nodo-a:8080 | HTTP (interfaz, `/salud`) y WebSocket `/ws` para usuarios del nodo A |
| 8082 | nodo-b:8080 | Lo mismo para el nodo B |
| (no se publica) | 8080 `/nodos` | Enlace WebSocket entre nodos, solo dentro de `red-mensajero` |

## Estructura

```
docker-compose.yml        dos servicios (nodo-a, nodo-b) y la red red-mensajero
servidor/Dockerfile       imagen de un nodo (python:3.12-slim + aiohttp)
servidor/servidor.py      HTTP estático + señalización WebSocket + enlace entre nodos + logs
servidor/cliente.py       cliente de consola para las pruebas sin interfaz
servidor/static/          interfaz web (fase 3)
docs/                     informe de investigación y diagramas UML
BITACORA.md               registro de sesiones de trabajo
```

## Problemas conocidos

- Si un nodo arranca antes que el otro, el log muestra `no se pudo conectar ... reintento`. Es normal: el enlace reintenta con espera creciente hasta que el otro nodo responde.
- La cámara y el micrófono solo funcionan en un contexto seguro (HTTPS o `localhost`). Se resolverá en la fase 3 con un proxy HTTPS (Caddy). Ver el informe, bloque D.
- La interfaz web todavía es una página de estado: la fase 3 agrega chat, videollamada y archivos.

## Video de demostración

Se agregará en la entrega final (30 de noviembre).
