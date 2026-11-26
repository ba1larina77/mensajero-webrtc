"""Genera boceto_interfaz.png (wireframe de la interfaz de la fase 3)."""
from PIL import Image, ImageDraw, ImageFont

F = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FB = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
f, fb, fs = ImageFont.truetype(F, 16), ImageFont.truetype(FB, 17), ImageFont.truetype(F, 13)
im = Image.new("RGB", (1200, 680), "white")
d = ImageDraw.Draw(im)
gris, azul, borde = (235, 238, 243), (31, 58, 95), (120, 130, 145)

def caja(x0, y0, x1, y1, fill="white", r=8):
    d.rounded_rectangle((x0, y0, x1, y1), r, fill=fill, outline=borde, width=2)

def boton(x, y, t, w=170):
    caja(x, y, x + w, y + 34, fill=gris, r=6)
    d.text((x + w / 2, y + 17), t, font=f, fill="black", anchor="mm")

caja(10, 10, 1190, 670, fill="#fafbfc")
d.rectangle((10, 10, 1190, 60), fill=azul)
d.text((30, 35), "Mensajero WebRTC", font=fb, fill="white", anchor="lm")
d.text((900, 35), "Usuario: ana  (nodo-a)", font=f, fill="white", anchor="lm")
# panel usuarios
caja(25, 75, 265, 600)
d.text((40, 95), "Conectados", font=fb, fill=azul)
d.ellipse((40, 132, 54, 146), fill=(46, 160, 67)); d.text((62, 139), "luis  (nodo-b)", font=f, fill="black", anchor="lm")
d.ellipse((40, 164, 54, 178), outline=borde, width=2); d.text((62, 171), "pedro  desconectado", font=f, fill="gray", anchor="lm")
for i, t in enumerate(["Llamar a luis", "Colgar", "Silenciar micro", "Apagar camara"]):
    boton(55, 230 + i * 50, t)
# video
caja(280, 75, 790, 600, fill="#20242b")
d.text((535, 320), "VIDEO REMOTO (luis)", font=fb, fill="white", anchor="mm")
caja(600, 470, 775, 585, fill="#3a404a")
d.text((687, 527), "mi video", font=f, fill="white", anchor="mm")
# chat
caja(805, 75, 1175, 600)
d.text((820, 95), "Chat con luis", font=fb, fill=azul)
y = 135
for quien, t in [("luis", "hola ana"), ("ana", "hola, te llamo")]:
    d.text((820, y), f"{quien}: {t}", font=f, fill="black"); y += 32
caja(820, y, 1160, y + 44, fill=gris)
d.text((832, y + 22), "informe.pdf  2,1 MB", font=f, fill="black", anchor="lm")
d.text((1150, y + 22), "Descargar", font=fs, fill=(26, 95, 180), anchor="rm"); y += 56
caja(820, y, 1160, y + 56, fill=gris)
d.text((832, y + 16), "video.mp4  25 MB  -  enviando", font=f, fill="black", anchor="lm")
d.rectangle((832, y + 34, 1148, y + 46), outline=borde); d.rectangle((832, y + 34, 832 + int(316 * .72), y + 46), fill=(46, 160, 67))
d.text((1148, y + 16), "72 %", font=fs, fill="black", anchor="rm")
caja(820, 500, 1080, 540); d.text((832, 520), "escribe un mensaje...", font=f, fill="gray", anchor="lm")
boton(1088, 503, "Enviar", w=72)
boton(820, 550, "Adjuntar archivo", w=340)
d.text((30, 635), "Estado: conectado al nodo-a   |   Llamada: activa (P2P)   |   Errores visibles aqui (ej. permiso de camara negado)",
       font=f, fill=(60, 60, 60), anchor="lm")
im.save("boceto_interfaz.png")
print("ok")
