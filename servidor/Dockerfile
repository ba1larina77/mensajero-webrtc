# Imagen de un nodo del mensajero (la misma para nodo-a y nodo-b).
FROM python:3.12-slim

# Python sin buffer: los logs salen al instante en "docker compose logs".
ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# Primero las dependencias: esta capa se reutiliza si solo cambia el codigo.
COPY requirements.txt .
RUN pip install -r requirements.txt

# Luego el codigo del servidor, el cliente de consola y la interfaz.
COPY servidor.py cliente.py ./
COPY static ./static

# Puertos internos: 8080 HTTP (enlace entre nodos) y 8443 HTTPS (navegadores).
EXPOSE 8080 8443

# Comprueba cada 15 s que el nodo responde.
HEALTHCHECK --interval=15s --timeout=3s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8080/salud')"

CMD ["python", "servidor.py"]
