"""Nodo del mensajero WebRTC: servidor web estatico + senalizacion WebSocket.

Laboratorio Mensajero WebRTC - Sistemas Distribuidos (UTP).
Autor: Juan Camilo Mejia Henao.

Cada nodo (contenedor Docker) ejecuta este mismo programa. Hace tres cosas:

1. Sirve la interfaz web (carpeta `static/`) por HTTP.
2. Atiende a los CLIENTES por WebSocket en /ws (navegadores o la consola).
3. Se enlaza con el OTRO NODO por WebSocket en /nodos, para reenviarle los
   mensajes dirigidos a usuarios que estan conectados alla.

El servidor solo transporta senalizacion y chat. El audio, el video y los
archivos viajaran directo entre navegadores por WebRTC (fase 3).

Formato de los mensajes (JSON, un objeto por mensaje WebSocket):
    {"tipo": "...", "de": "ana", "para": "luis", "id": "...", "ts": "...", ...}

Variables de entorno:
    NODO_ID       nombre de este nodo (ej. nodo-a)
    PEER_URL      URL WebSocket del otro nodo (ej. ws://nodo-b:8080/nodos)
    PUERTO        puerto HTTP interno (por defecto 8080): enlace entre nodos y pruebas
    PUERTO_HTTPS  puerto HTTPS interno (por defecto 8443): navegadores (camara y microfono)
    HOST_IP       IP(s) por las que el navegador abre la pagina, separadas por coma;
                  se incluyen en el certificado autofirmado (ej. 192.168.56.10)
"""

import asyncio
import ipaddress
import json
import logging
import os
import ssl
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

from aiohttp import WSMsgType, web, ClientSession, ClientError

NODO_ID = os.environ.get("NODO_ID", "nodo-local")
PEER_URL = os.environ.get("PEER_URL", "")
PUERTO = int(os.environ.get("PUERTO", "8080"))
PUERTO_HTTPS = int(os.environ.get("PUERTO_HTTPS", "8443"))
HOST_IP = [x.strip() for x in os.environ.get("HOST_IP", "").split(",") if x.strip()]
CARPETA = Path(__file__).parent
CARPETA_LOGS = Path(os.environ.get("CARPETA_LOGS", CARPETA / "logs"))
CARPETA_CERTS = Path(os.environ.get("CARPETA_CERTS", CARPETA / "certs"))

# Tipos que se reenvian a un destinatario concreto (chat + senalizacion WebRTC).
TIPOS_DIRIGIDOS = {"chat", "oferta", "respuesta", "candidato", "colgar"}


# ------------------------------------------------------------------ registro
def configurar_logs():
    CARPETA_LOGS.mkdir(parents=True, exist_ok=True)
    formato = logging.Formatter(
        f"%(asctime)s | {NODO_ID} | %(levelname)-5s | %(message)s", "%Y-%m-%d %H:%M:%S")
    log = logging.getLogger("mensajero")
    log.setLevel(logging.INFO)
    for manejador in (logging.StreamHandler(sys.stdout),
                      logging.FileHandler(CARPETA_LOGS / f"{NODO_ID}.log", encoding="utf-8")):
        manejador.setFormatter(formato)
        log.addHandler(manejador)
    return log


log = configurar_logs()


def ahora():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def resumen(msg):
    """Texto corto de un mensaje para los logs (sin volcar SDP enteros)."""
    tipo = msg.get("tipo")
    if tipo == "chat":
        return f"chat {msg.get('de')} -> {msg.get('para')}: {msg.get('texto')!r}"
    if tipo in ("oferta", "respuesta", "candidato", "colgar"):
        return f"{tipo} {msg.get('de')} -> {msg.get('para')}"
    return json.dumps(msg, ensure_ascii=False)[:160]


# ------------------------------------------------------------------ estado
class Estado:
    def __init__(self):
        self.locales = {}        # usuario -> WebSocketResponse (clientes de ESTE nodo)
        self.remotos = set()     # usuarios conectados en el OTRO nodo
        self.nodo_remoto = "otro-nodo"  # nombre que el otro nodo anuncia
        self.enlace_salida = None  # WebSocket hacia el otro nodo (para enviarle)
        self.candado = asyncio.Lock()

    def usuarios(self):
        lista = [{"usuario": u, "nodo": NODO_ID} for u in sorted(self.locales)]
        lista += [{"usuario": u, "nodo": self.nodo_remoto} for u in sorted(self.remotos)]
        return lista


estado = Estado()


async def enviar_json(ws, msg):
    try:
        await ws.send_str(json.dumps(msg, ensure_ascii=False))
        return True
    except (ConnectionResetError, RuntimeError):
        return False


async def a_nodo_remoto(msg):
    """Envia un mensaje al otro nodo por el enlace de salida."""
    ws = estado.enlace_salida
    if ws is None or ws.closed:
        return False
    return await enviar_json(ws, msg)


async def avisar_usuarios():
    """Envia a cada cliente local la lista actualizada de usuarios."""
    aviso = {"tipo": "usuarios", "lista": estado.usuarios(), "ts": ahora()}
    for ws in list(estado.locales.values()):
        await enviar_json(ws, aviso)


async def entregar(msg, desde_nodo=False):
    """Entrega un mensaje dirigido: a un cliente local o al otro nodo."""
    para = msg.get("para")
    ws = estado.locales.get(para)
    if ws is not None:
        if await enviar_json(ws, msg):
            log.info("ENTREGA   %s%s", resumen(msg), " (llego del otro nodo)" if desde_nodo else "")
            return True
    if not desde_nodo and await a_nodo_remoto({**msg, "via": NODO_ID}):
        log.info("REENVIO   %s -> otro nodo", resumen(msg))
        return True
    log.warning("SIN DESTINO %s (usuario no conectado)", resumen(msg))
    return False


# ------------------------------------------------------------------ clientes /ws
async def manejar_cliente(request):
    ws = web.WebSocketResponse(heartbeat=20)
    await ws.prepare(request)
    usuario = None
    origen = request.remote
    try:
        async for frame in ws:
            if frame.type != WSMsgType.TEXT:
                continue
            try:
                msg = json.loads(frame.data)
                tipo = msg.get("tipo")
            except (json.JSONDecodeError, AttributeError):
                await enviar_json(ws, {"tipo": "error", "texto": "JSON invalido"})
                continue

            if tipo == "registro":
                nombre = str(msg.get("usuario", "")).strip().lower()
                if not nombre or nombre in estado.locales or nombre in estado.remotos:
                    await enviar_json(ws, {"tipo": "error",
                                           "texto": f"nombre '{nombre}' invalido o en uso"})
                    continue
                usuario = nombre
                estado.locales[usuario] = ws
                log.info("CONEXION  %s desde %s", usuario, origen)
                await enviar_json(ws, {"tipo": "bienvenida", "usuario": usuario,
                                       "nodo": NODO_ID, "ts": ahora()})
                await a_nodo_remoto({"tipo": "presencia", "usuario": usuario,
                                     "estado": "conectado", "via": NODO_ID})
                await avisar_usuarios()
            elif usuario is None:
                await enviar_json(ws, {"tipo": "error", "texto": "primero envia un registro"})
            elif tipo in TIPOS_DIRIGIDOS:
                msg.update({"de": usuario, "id": msg.get("id") or uuid.uuid4().hex[:12],
                            "ts": ahora(), "nodo_origen": NODO_ID})
                if not await entregar(msg):
                    await enviar_json(ws, {"tipo": "error",
                                           "texto": f"'{msg.get('para')}' no esta conectado"})
            elif tipo == "listar":
                await enviar_json(ws, {"tipo": "usuarios", "lista": estado.usuarios()})
            else:
                await enviar_json(ws, {"tipo": "error", "texto": f"tipo desconocido: {tipo}"})
    finally:
        if usuario and estado.locales.get(usuario) is ws:
            del estado.locales[usuario]
            log.info("DESCONEXION %s", usuario)
            await a_nodo_remoto({"tipo": "presencia", "usuario": usuario,
                                 "estado": "desconectado", "via": NODO_ID})
            await avisar_usuarios()
    return ws


# ------------------------------------------------------------------ nodos /nodos
async def manejar_nodo_entrante(request):
    """El otro nodo se conecta aqui para ENVIARNOS sus mensajes."""
    ws = web.WebSocketResponse(heartbeat=20)
    await ws.prepare(request)
    log.info("ENLACE    entrante desde el otro nodo (%s)", request.remote)
    try:
        async for frame in ws:
            if frame.type != WSMsgType.TEXT:
                continue
            msg = json.loads(frame.data)
            tipo = msg.get("tipo")
            if tipo == "hola":
                estado.nodo_remoto = msg.get("nodo", "otro-nodo")
                log.info("ENLACE    el nodo '%s' se presento", estado.nodo_remoto)
                estado.remotos = set(msg.get("usuarios", []))
                await avisar_usuarios()
            elif tipo == "presencia":
                if msg.get("estado") == "conectado":
                    estado.remotos.add(msg["usuario"])
                else:
                    estado.remotos.discard(msg["usuario"])
                log.info("PRESENCIA %s %s en %s", msg["usuario"], msg["estado"], msg.get("via"))
                await avisar_usuarios()
            elif tipo in TIPOS_DIRIGIDOS:
                await entregar(msg, desde_nodo=True)
    finally:
        log.warning("ENLACE    entrante cerrado")
        estado.remotos.clear()
        await avisar_usuarios()
    return ws


async def enlace_salida(app):
    """Mantiene abierta la conexion HACIA el otro nodo (con reintentos)."""
    if not PEER_URL:
        log.info("ENLACE    sin PEER_URL: nodo aislado")
        return
    espera = 1
    async with ClientSession() as sesion:
        while True:
            try:
                async with sesion.ws_connect(PEER_URL, heartbeat=20) as ws:
                    estado.enlace_salida = ws
                    espera = 1
                    log.info("ENLACE    conectado al otro nodo en %s", PEER_URL)
                    await enviar_json(ws, {"tipo": "hola", "nodo": NODO_ID,
                                           "usuarios": sorted(estado.locales)})
                    async for _ in ws:      # solo esperamos a que se cierre
                        pass
            except (ClientError, OSError) as e:
                log.warning("ENLACE    no se pudo conectar a %s (%s); reintento en %ss",
                            PEER_URL, type(e).__name__, espera)
            finally:
                estado.enlace_salida = None
            await asyncio.sleep(espera)
            espera = min(espera * 2, 10)


async def iniciar_enlace(app):
    app["tarea_enlace"] = asyncio.create_task(enlace_salida(app))


async def detener_enlace(app):
    app["tarea_enlace"].cancel()


# ------------------------------------------------------------------ HTTP
async def salud(request):
    return web.json_response({"nodo": NODO_ID, "usuarios_locales": sorted(estado.locales),
                              "usuarios_remotos": sorted(estado.remotos),
                              "enlace_con_otro_nodo": estado.enlace_salida is not None})


async def inicio(request):
    return web.FileResponse(CARPETA / "static" / "index.html")


@web.middleware
async def sin_cache(request, handler):
    """La interfaz se sirve sin cache para que el navegador siempre tome la ultima version."""
    respuesta = await handler(request)
    if request.path == "/" or request.path.startswith("/static/"):
        respuesta.headers["Cache-Control"] = "no-store"
    return respuesta


def generar_certificado():
    """Crea (una sola vez) un certificado autofirmado para servir la interfaz por HTTPS.

    getUserMedia (camara y microfono) solo funciona en un contexto seguro: HTTPS o
    localhost. El certificado incluye localhost, el nombre del nodo y las IPs de
    HOST_IP. El navegador mostrara una advertencia que se acepta una vez.
    """
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import NameOID
    from datetime import timedelta

    CARPETA_CERTS.mkdir(parents=True, exist_ok=True)
    cert, clave = CARPETA_CERTS / f"{NODO_ID}.crt", CARPETA_CERTS / f"{NODO_ID}.key"
    contexto = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    if cert.exists() and clave.exists():          # se reutiliza: el navegador no vuelve a advertir
        contexto.load_cert_chain(cert, clave)
        log.info("TLS       usando certificado existente %s", cert.name)
        return contexto
    nombres = [x509.DNSName("localhost"), x509.DNSName(NODO_ID),
               x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]
    for ip in HOST_IP:
        try:
            nombres.append(x509.IPAddress(ipaddress.ip_address(ip)))
        except ValueError:
            nombres.append(x509.DNSName(ip))
    llave = ec.generate_private_key(ec.SECP256R1())
    sujeto = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"Mensajero WebRTC {NODO_ID}")])
    hoy = datetime.now(timezone.utc)
    certificado = (x509.CertificateBuilder().subject_name(sujeto).issuer_name(sujeto)
                   .public_key(llave.public_key()).serial_number(x509.random_serial_number())
                   .not_valid_before(hoy - timedelta(days=1))
                   .not_valid_after(hoy + timedelta(days=365))
                   .add_extension(x509.SubjectAlternativeName(nombres), critical=False)
                   .sign(llave, hashes.SHA256()))
    cert.write_bytes(certificado.public_bytes(serialization.Encoding.PEM))
    clave.write_bytes(llave.private_bytes(serialization.Encoding.PEM,
                                          serialization.PrivateFormat.TraditionalOpenSSL,
                                          serialization.NoEncryption()))
    log.info("TLS       certificado autofirmado para: localhost, %s, 127.0.0.1%s",
             NODO_ID, "".join(", " + ip for ip in HOST_IP))
    contexto.load_cert_chain(cert, clave)
    return contexto


async def ejecutar():
    app = crear_app()
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "0.0.0.0", PUERTO).start()
    log.info("INICIO    nodo %s: HTTP en :%s y HTTPS en :%s (otro nodo: %s)",
             NODO_ID, PUERTO, PUERTO_HTTPS, PEER_URL or "ninguno")
    await web.TCPSite(runner, "0.0.0.0", PUERTO_HTTPS, ssl_context=generar_certificado()).start()
    await asyncio.Event().wait()        # corre hasta que se detenga el contenedor


def crear_app():
    app = web.Application(middlewares=[sin_cache])
    app.router.add_get("/", inicio)
    app.router.add_get("/salud", salud)
    app.router.add_get("/ws", manejar_cliente)
    app.router.add_get("/nodos", manejar_nodo_entrante)
    app.router.add_static("/static/", CARPETA / "static")
    app.on_startup.append(iniciar_enlace)
    app.on_cleanup.append(detener_enlace)
    return app


if __name__ == "__main__":
    try:
        asyncio.run(ejecutar())
    except KeyboardInterrupt:
        pass
