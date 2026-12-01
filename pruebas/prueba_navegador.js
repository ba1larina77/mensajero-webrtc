// Prueba automatica de extremo a extremo: dos navegadores Chromium (camara y
// microfono simulados) conectados a los dos nodos por HTTPS.
// Uso:  npm install playwright && npx playwright install chromium
//       URL_A=https://192.168.56.10:8443 URL_B=https://192.168.56.10:8444 node prueba_navegador.js
const { chromium } = require("playwright");
const fs = require("fs"), os = require("os"), path = require("path");
const URL_A = process.env.URL_A || "https://localhost:8443";
const URL_B = process.env.URL_B || "https://localhost:8444";
const GRANDE = path.join(os.tmpdir(), "prueba_25MB.bin");
const FOTO = path.join(os.tmpdir(), "prueba_foto.svg");
fs.writeFileSync(GRANDE, require("crypto").randomBytes(25 * 1024 * 1024));
fs.writeFileSync(FOTO, '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#2878c8"/></svg>');
const R = [];
const ok = (n, v, extra = "") => { R.push([n, v]); console.log(`${v ? "OK   " : "FALLA"} ${n} ${extra}`); };

(async () => {
  const browser = await chromium.launch({ args: [
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--ignore-certificate-errors"] });
  const ctx = () => browser.newContext({ ignoreHTTPSErrors: true, permissions: ["camera", "microphone"] });
  const cA = await ctx(), cB = await ctx();
  const A = await cA.newPage(), B = await cB.newPage();
  for (const p of [A, B]) p.on("pageerror", (e) => console.log("pageerror", e.message));

  await A.goto(URL_A); await B.goto(URL_B);
  await A.fill("#campo-usuario", "ana"); await A.click("#boton-entrar");
  await B.fill("#campo-usuario", "luis"); await B.click("#boton-entrar");
  await A.waitForSelector("#lista-usuarios li"); await B.waitForSelector("#lista-usuarios li");
  ok("lista de usuarios cruzada", (await A.textContent("#lista-usuarios")).includes("luis") &&
     (await B.textContent("#lista-usuarios")).includes("ana"));

  // Chat en ambos sentidos
  await A.fill("#campo-mensaje", "hola luis desde nodo-a"); await A.click("#boton-enviar");
  await B.waitForFunction(() => document.getElementById("mensajes").textContent.includes("hola luis desde nodo-a"), null, { timeout: 5000 });
  await B.fill("#campo-mensaje", "hola ana desde nodo-b"); await B.click("#boton-enviar");
  await A.waitForFunction(() => document.getElementById("mensajes").textContent.includes("hola ana desde nodo-b"), null, { timeout: 5000 });
  ok("chat en ambos sentidos", true);

  // Canal de datos y archivo grande (25 MB)
  await A.waitForSelector("#boton-adjuntar:not([disabled])", { timeout: 15000 });
  await B.waitForSelector("#boton-adjuntar:not([disabled])", { timeout: 15000 });
  ok("canal de archivos abierto", true);
  const t0 = Date.now();
  await A.setInputFiles("#campo-archivo", GRANDE);
  await B.waitForFunction(() => document.getElementById("mensajes").textContent.includes("SHA-256 verificado"), null, { timeout: 120000 });
  await A.waitForFunction(() => document.getElementById("mensajes").textContent.includes("Entregado y verificado"), null, { timeout: 20000 });
  ok("archivo de 25 MB recibido y verificado", true, `(${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  // imagen en sentido contrario
  await B.setInputFiles("#campo-archivo", FOTO);
  await A.waitForSelector("#mensajes img", { timeout: 15000 });
  ok("imagen B->A con vista previa", true);
  ok("enlace de descarga", (await A.$$("#mensajes a[download]")).length >= 1);

  // Videollamada
  await A.click("#boton-llamar");
  await B.waitForSelector("#llamada-entrante:not([hidden])", { timeout: 10000 });
  await B.click("#boton-aceptar");
  await A.waitForFunction(() => document.getElementById("estado-llamada").textContent.includes("conectada"), null, { timeout: 20000 });
  await B.waitForFunction(() => document.getElementById("estado-llamada").textContent.includes("conectada"), null, { timeout: 20000 });
  await A.waitForFunction(() => document.getElementById("video-remoto").videoWidth > 0, null, { timeout: 10000 });
  await B.waitForFunction(() => document.getElementById("video-remoto").videoWidth > 0, null, { timeout: 10000 });
  ok("videollamada con video en ambos sentidos", true);
 
  await A.click("#boton-micro"); await A.click("#boton-camara");
  const pistas = await A.evaluate(() => {
    const s = document.getElementById("video-local").srcObject;
    return [s.getAudioTracks()[0].enabled, s.getVideoTracks()[0].enabled];
  });
  ok("silenciar micro y apagar camara", !pistas[0] && !pistas[1]);
  await A.click("#boton-micro"); await A.click("#boton-camara");
  await B.click("#boton-colgar");
  await A.waitForFunction(() => document.getElementById("mensajes").textContent.includes("luis colgó"), null, { timeout: 5000 });
  ok("colgar desde B se refleja en A", (await A.textContent("#estado-llamada")) === "Sin llamada");

  // Rechazo
  await A.click("#boton-llamar");
  await B.waitForSelector("#llamada-entrante:not([hidden])");
  await B.click("#boton-rechazar");
  await A.waitForFunction(() => document.getElementById("error-global").textContent.includes("rechazó"), null, { timeout: 5000 });
  ok("llamada rechazada con error visible", true);

  // Permiso de camara negado
  await A.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denegado", "NotAllowedError")); });
  await A.click("#boton-llamar");
  await A.waitForFunction(() => document.getElementById("error-global").textContent.includes("Permiso de cámara"), null, { timeout: 5000 });
  ok("permiso de camara negado: error visible", true);
  await A.reload(); await A.fill("#campo-usuario", "ana"); await A.click("#boton-entrar");
  await A.waitForSelector("#boton-adjuntar:not([disabled])", { timeout: 15000 });

  // Archivo interrumpido: el receptor cierra la pestana a mitad de la transferencia
  await A.setInputFiles("#campo-archivo", GRANDE);
  await B.waitForFunction(() => /Recibiendo [1-9]/.test(document.getElementById("mensajes").textContent), null, { timeout: 30000 });
  await B.close();
  await A.waitForFunction(() => document.getElementById("mensajes").textContent.includes("interrumpid"), null, { timeout: 15000 });
  ok("archivo interrumpido: error visible", true);
  await A.waitForFunction(() => document.getElementById("mensajes").textContent.includes("luis se desconectó"), null, { timeout: 10000 });
  ok("el otro extremo se desconecta: aviso visible", true);

  console.log(`\n${R.filter((r) => r[1]).length}/${R.length} pruebas OK`);
  await browser.close();
})().catch((e) => { console.log("ERROR", e.message); process.exit(1); });
