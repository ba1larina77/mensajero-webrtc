"""Cliente de consola para probar la senalizacion sin interfaz grafica.

Uso (dentro de un contenedor o con Python + aiohttp en cualquier equipo):

    python cliente.py ana                              # modo interactivo
    python cliente.py luis --url ws://nodo-b:8080/ws   # contra otro nodo
    python cliente.py ana --enviar luis "hola"         # envia un mensaje y sale

En modo interactivo:
    @luis hola que tal   -> mensaje de chat para luis
    hola                 -> mensaje para el ultimo destinatario usado
    /usuarios            -> lista de usuarios conectados en ambos nodos
    /salir               -> desconectarse
"""

import argparse
import asyncio
import json
import sys

from aiohttp import ClientSession, WSMsgType, ClientError


def mostrar(msg):
    tipo = msg.get("tipo")
    if tipo == "chat":
        print(f"\r[{msg.get('ts', '')[11:19]}] {msg['de']} (via {msg.get('nodo_origen')}): "
              f"{msg.get('texto')}")
    elif tipo == "usuarios":
        lista = ", ".join(f"{u['usuario']}@{u['nodo']}" for u in msg["lista"]) or "(nadie)"
        print(f"\r* Conectados: {lista}")
    elif tipo == "bienvenida":
        print(f"\r* Registrado como '{msg['usuario']}' en {msg['nodo']}")
    elif tipo == "error":
        print(f"\r! Error: {msg['texto']}")
    else:
        print(f"\r< {json.dumps(msg, ensure_ascii=False)}")
    sys.stdout.flush()


async def escuchar(ws):
    async for frame in ws:
        if frame.type == WSMsgType.TEXT:
            mostrar(json.loads(frame.data))
    print("\r* El servidor cerro la conexion.")


async def interactivo(ws):
    destino = None
    loop = asyncio.get_running_loop()
    while True:
        linea = await loop.run_in_executor(None, sys.stdin.readline)
        if not linea:                      # fin de la entrada (Ctrl+D)
            return
        linea = linea.strip()
        if not linea:
            continue
        if linea == "/salir":
            return
        if linea == "/usuarios":
            await ws.send_json({"tipo": "listar"})
            continue
        if linea.startswith("@"):
            destino, _, linea = linea[1:].partition(" ")
        if not destino:
            print("! Indica el destinatario la primera vez: @usuario mensaje")
            continue
        await ws.send_json({"tipo": "chat", "para": destino, "texto": linea})


async def principal(args):
    try:
        async with ClientSession() as sesion:
            async with sesion.ws_connect(args.url) as ws:
                await ws.send_json({"tipo": "registro", "usuario": args.usuario})
                receptor = asyncio.create_task(escuchar(ws))
                if args.enviar:
                    await asyncio.sleep(args.espera)       # da tiempo a que el otro se registre
                    para, texto = args.enviar
                    await ws.send_json({"tipo": "chat", "para": para, "texto": texto})
                    await asyncio.sleep(args.espera)
                else:
                    print("Escribe '@usuario mensaje'. /usuarios para listar, /salir para terminar.")
                    tarea = asyncio.create_task(interactivo(ws))
                    await asyncio.wait({receptor, tarea}, return_when=asyncio.FIRST_COMPLETED)
                    tarea.cancel()
                receptor.cancel()
    except (ClientError, OSError) as e:
        print(f"! No se pudo conectar a {args.url}: {e}")
        sys.exit(1)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="Cliente de consola del mensajero")
    p.add_argument("usuario")
    p.add_argument("--url", default="ws://localhost:8080/ws")
    p.add_argument("--enviar", nargs=2, metavar=("PARA", "TEXTO"))
    p.add_argument("--espera", type=float, default=1.0)
    try:
        asyncio.run(principal(p.parse_args()))
    except KeyboardInterrupt:
        pass
