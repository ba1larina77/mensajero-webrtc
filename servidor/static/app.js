/*
 * Mensajero WebRTC - cliente web (fase 3)
 * Autor: Juan Camilo Mejia Henao - Sistemas Distribuidos, UTP
 *
 * Tres canales distintos:
 *  1. WebSocket con el nodo (/ws): registro, lista de usuarios, chat y
 *     SENALIZACION (oferta, respuesta, candidatos ICE, colgar).
 *  2. RTCPeerConnection "media": la videollamada (audio y video P2P).
 *  3. RTCPeerConnection "datos" con un RTCDataChannel: archivos P2P.
 * Cada mensaje de senalizacion lleva el campo "canal" ("media" o "datos")
 * para saber a cual de las dos conexiones entre pares pertenece.
 */
"use strict";

const CONFIG_ICE = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
const FRAGMENTO = 16 * 1024;              // 16 KiB: tamano seguro entre navegadores
const BUFFER_ALTO = 4 * 1024 * 1024;      // si hay mas de 4 MB sin enviar, se pausa
const BUFFER_BAJO = 1 * 1024 * 1024;      // se reanuda cuando baja de 1 MB

const $ = (id) => document.getElementById(id);

const estado = {
  yo: null,
  nodo: null,
  ws: null,
  enLinea: new Map(),      // usuario -> nodo (usuarios conectados ahora)
  conocidos: new Set(),
  primeraLista: true,      // para no anunciar "se conecto" con la lista inicial    // usuarios vistos alguna vez (para mostrarlos desconectados)
  elegido: null,           // con quien se esta chateando
  chats: {},               // usuario -> [elementos del chat]
  noLeidos: {},
  datos: {},               // usuario -> {pc, dc, pendientes, cola, enviando, recibiendo, esperandoOk}
  llamada: null,           // {peer, pc, local, pendientes, saliente}
  entrante: null,          // oferta de llamada recibida que aun no se acepta
};

// ------------------------------------------------------------------ utilidades
function hora(ts) {
  const d = ts ? new Date(ts) : new Date();
  return d.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" });
}
function tamano(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
function nuevoId() {
  return (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now());
}
let temporizadorError = null;
function mostrarError(texto) {
  console.warn("[mensajero]", texto);
  $("error-global").textContent = "⚠ " + texto;
  clearTimeout(temporizadorError);
  temporizadorError = setTimeout(() => ($("error-global").textContent = ""), 10000);
}
function enviar(msg) {
  if (estado.ws && estado.ws.readyState === WebSocket.OPEN) {
    estado.ws.send(JSON.stringify(msg));
    return true;
  }
  mostrarError("No hay conexión con el servidor de señalización");
  return false;
}
async function sha256(buffer) {
  if (!crypto.subtle) return null;  // solo existe en contexto seguro (HTTPS)
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ------------------------------------------------------------------ entrada
window.addEventListener("load", async () => {
  try {
    const salud = await (await fetch("/salud")).json();
    estado.nodo = salud.nodo;
    $("nombre-nodo").textContent = salud.nodo;
  } catch { $("nombre-nodo").textContent = "desconocido"; }
  if (!window.isSecureContext) $("aviso-inseguro").hidden = false;
  $("campo-usuario").focus();
});

$("form-entrada").addEventListener("submit", (e) => {
  e.preventDefault();
  const nombre = $("campo-usuario").value.trim().toLowerCase();
  if (nombre) conectar(nombre);
});

function conectar(nombre) {
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  const ws = new WebSocket(url);
  estado.ws = ws;
  ws.onopen = () => ws.send(JSON.stringify({ tipo: "registro", usuario: nombre }));
  ws.onmessage = (e) => manejarServidor(JSON.parse(e.data));
  ws.onclose = () => {
    if (!estado.yo) {
      $("error-entrada").textContent = "No se pudo conectar con el servidor.";
      $("error-entrada").hidden = false;
      return;
    }
    $("estado-conexion").textContent = "● Desconectado del servidor (reintentando…)";
    $("estado-conexion").style.color = "var(--rojo)";
    mostrarError("Se perdió la conexión con el servidor de señalización");
    estado.enLinea.clear();
    pintarUsuarios();
    setTimeout(() => conectar(estado.yo), 3000);
  };
}

// ------------------------------------------------------------------ mensajes del servidor
function manejarServidor(msg) {
  switch (msg.tipo) {
    case "bienvenida":
      estado.yo = msg.usuario;
      estado.nodo = msg.nodo;
      $("pantalla-entrada").hidden = true;
      $("pantalla-app").hidden = false;
      $("yo").textContent = msg.usuario;
      $("mi-nodo").textContent = msg.nodo;
      $("estado-conexion").textContent = `● Conectado a ${msg.nodo}`;
      $("estado-conexion").style.color = "var(--verde)";
      break;
    case "error":
      if (!estado.yo) {
        $("error-entrada").textContent = msg.texto;
        $("error-entrada").hidden = false;
        estado.ws.onclose = null;
        estado.ws.close();
      } else mostrarError(msg.texto);
      break;
    case "usuarios":
      actualizarUsuarios(msg.lista);
      break;
    case "chat":
      agregarTexto(msg.de, msg.de, msg.texto, msg.ts, false);
      break;
    case "oferta":
    case "respuesta":
    case "candidato":
    case "colgar":
      if (msg.canal === "datos") senalDatos(msg);
      else senalMedia(msg);
      break;
  }
}

// ------------------------------------------------------------------ usuarios
function actualizarUsuarios(lista) {
  const antes = new Set(estado.enLinea.keys());
  estado.enLinea = new Map(lista.filter((u) => u.usuario !== estado.yo).map((u) => [u.usuario, u.nodo]));
  for (const u of estado.enLinea.keys()) {
    estado.conocidos.add(u);
    if (!antes.has(u) && !estado.primeraLista) agregarSistema(u, `${u} se conectó`);
  }
  for (const u of antes) {
    if (!estado.enLinea.has(u)) {
      agregarSistema(u, `${u} se desconectó`);
      cerrarDatos(u);
      if (estado.llamada && estado.llamada.peer === u) terminarLlamada(`${u} se desconectó: llamada terminada`, true);
      if (estado.entrante && estado.entrante.de === u) ocultarEntrante();
      if (u === estado.elegido) mostrarError(`${u} se desconectó`);
    }
  }
  estado.primeraLista = false;
  if (!estado.elegido && estado.enLinea.size) elegir([...estado.enLinea.keys()][0]);
  sincronizarDatos();
  pintarUsuarios();
}

function pintarUsuarios() {
  const ul = $("lista-usuarios");
  ul.innerHTML = "";
  const todos = [...new Set([...estado.enLinea.keys(), ...estado.conocidos])].sort();
  $("sin-usuarios").hidden = todos.length > 0;
  for (const u of todos) {
    const li = document.createElement("li");
    const enLinea = estado.enLinea.has(u);
    li.innerHTML = `<span class="punto ${enLinea ? "en-linea" : ""}"></span>
      <span><b></b><br><small class="sutil"></small></span>`;
    li.querySelector("b").textContent = u;
    li.querySelector("small").textContent = enLinea ? `en línea · ${estado.enLinea.get(u)}` : "desconectado";
    if (estado.noLeidos[u]) {
      const badge = document.createElement("span");
      badge.className = "insignia";
      badge.textContent = estado.noLeidos[u];
      li.appendChild(badge);
    }
    if (u === estado.elegido) li.classList.add("elegido");
    li.onclick = () => elegir(u);
    ul.appendChild(li);
  }
  actualizarBotones();
}

function elegir(u) {
  estado.elegido = u;
  estado.noLeidos[u] = 0;
  const caja = $("mensajes");
  caja.innerHTML = "";
  for (const el of estado.chats[u] || []) caja.appendChild(el);
  caja.scrollTop = caja.scrollHeight;
  pintarUsuarios();
}

function actualizarBotones() {
  const u = estado.elegido;
  const enLinea = u && estado.enLinea.has(u);
  const ll = estado.llamada;
  $("titulo-chat").textContent = u ? `Chat con ${u} ${enLinea ? "(en línea)" : "(desconectado)"}` : "Elige a alguien de la lista";
  $("campo-mensaje").disabled = !enLinea;
  $("boton-enviar").disabled = !enLinea;
  $("boton-llamar").disabled = !enLinea || !!ll;
  $("boton-llamar").textContent = u ? `Llamar a ${u}` : "Llamar";
  $("boton-colgar").disabled = !ll;
  const tieneAudio = ll && ll.local && ll.local.getAudioTracks().length;
  const tieneVideo = ll && ll.local && ll.local.getVideoTracks().length;
  $("boton-micro").disabled = !tieneAudio;
  $("boton-camara").disabled = !tieneVideo;
  const d = u && estado.datos[u];
  const abierto = d && d.dc && d.dc.readyState === "open";
  $("boton-adjuntar").disabled = !abierto;
  $("estado-datos").textContent = !u ? "" : abierto ? "Canal de archivos P2P: abierto"
    : enLinea ? "Canal de archivos P2P: conectando…" : "Canal de archivos: no disponible";
}

// ------------------------------------------------------------------ chat
function agregarAlChat(u, el, cuenta = true) {
  (estado.chats[u] ||= []).push(el);
  if (u === estado.elegido) {
    $("mensajes").appendChild(el);
    $("mensajes").scrollTop = $("mensajes").scrollHeight;
  } else {
    if (cuenta) estado.noLeidos[u] = (estado.noLeidos[u] || 0) + 1;
    if (!estado.elegido) elegir(u);
    pintarUsuarios();
  }
}
function agregarTexto(u, autor, texto, ts, mio) {
  const el = document.createElement("div");
  el.className = "msg" + (mio ? " mio" : "");
  el.innerHTML = `<span class="hora"></span><span class="texto"></span>`;
  el.querySelector(".hora").textContent = `${mio ? "Tú" : autor} · ${hora(ts)}`;
  el.querySelector(".texto").textContent = texto;
  agregarAlChat(u, el);
}
function agregarSistema(u, texto) {
  const el = document.createElement("div");
  el.className = "msg sistema";
  el.textContent = `${texto} · ${hora()}`;
  agregarAlChat(u, el, false);
}

$("form-chat").addEventListener("submit", (e) => {
  e.preventDefault();
  const texto = $("campo-mensaje").value.trim();
  if (!texto || !estado.elegido) return;
  if (enviar({ tipo: "chat", para: estado.elegido, texto })) {
    agregarTexto(estado.elegido, estado.yo, texto, null, true);
    $("campo-mensaje").value = "";
  }
});

// ------------------------------------------------------------------ canal de DATOS (archivos)
// Para evitar que ambos inicien a la vez ("glare"), la conexion de datos la
// inicia siempre el usuario cuyo nombre es menor alfabeticamente.
function sincronizarDatos() {
  for (const u of estado.enLinea.keys()) {
    if (!estado.datos[u] && estado.yo < u) crearDatos(u, true);
  }
}

function crearDatos(peer, iniciador) {
  const pc = new RTCPeerConnection(CONFIG_ICE);
  const d = { pc, dc: null, pendientes: [], cola: [], enviando: null, recibiendo: null, esperandoOk: {} };
  estado.datos[peer] = d;
  pc.onicecandidate = (e) => {
    if (e.candidate) enviar({ tipo: "candidato", para: peer, canal: "datos", candidato: e.candidate });
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") mostrarError(`No se pudo abrir el canal de archivos con ${peer}`);
    actualizarBotones();
  };
  if (iniciador) {
    configurarCanal(peer, d, pc.createDataChannel("archivos", { ordered: true }));
    pc.createOffer()
      .then((o) => pc.setLocalDescription(o))
      .then(() => enviar({ tipo: "oferta", para: peer, canal: "datos", sdp: pc.localDescription }))
      .catch((err) => mostrarError("Error creando el canal de archivos: " + err.message));
  } else {
    pc.ondatachannel = (e) => configurarCanal(peer, d, e.channel);
  }
  return d;
}

function cerrarDatos(peer) {
  const d = estado.datos[peer];
  if (!d) return;
  delete estado.datos[peer];
  try { d.pc.close(); } catch {}
  if (d.recibiendo) marcarInterrumpido(d.recibiendo.ui, peer);
}

async function aplicarPendientes(pc, lista) {
  for (const c of lista.splice(0)) {
    try { await pc.addIceCandidate(c); } catch (err) { console.warn("candidato", err); }
  }
}

async function senalDatos(msg) {
  const peer = msg.de;
  try {
    if (msg.tipo === "oferta") {
      cerrarDatos(peer);                       // el otro reinicio: empezamos de cero
      const d = crearDatos(peer, false);
      await d.pc.setRemoteDescription(msg.sdp);
      await aplicarPendientes(d.pc, d.pendientes);
      await d.pc.setLocalDescription(await d.pc.createAnswer());
      enviar({ tipo: "respuesta", para: peer, canal: "datos", sdp: d.pc.localDescription });
    } else if (msg.tipo === "respuesta") {
      const d = estado.datos[peer];
      if (d) { await d.pc.setRemoteDescription(msg.sdp); await aplicarPendientes(d.pc, d.pendientes); }
    } else if (msg.tipo === "candidato") {
      const d = estado.datos[peer];
      if (!d) return;
      if (d.pc.remoteDescription) await d.pc.addIceCandidate(msg.candidato);
      else d.pendientes.push(msg.candidato);
    }
  } catch (err) {
    mostrarError(`Error en el canal de archivos con ${peer}: ${err.message}`);
  }
}

function configurarCanal(peer, d, dc) {
  d.dc = dc;
  dc.binaryType = "arraybuffer";
  dc.bufferedAmountLowThreshold = BUFFER_BAJO;
  dc.onopen = () => actualizarBotones();
  dc.onclose = () => {
    if (d.recibiendo) { marcarInterrumpido(d.recibiendo.ui, peer); d.recibiendo = null; }
    actualizarBotones();
  };
  dc.onmessage = (e) => recibirDatos(peer, d, e.data);
}

// ---- envio
$("boton-adjuntar").onclick = () => $("campo-archivo").click();
$("campo-archivo").onchange = () => {
  const peer = estado.elegido;
  for (const archivo of $("campo-archivo").files) encolarArchivo(peer, archivo);
  $("campo-archivo").value = "";
};

function encolarArchivo(peer, archivo) {
  const d = estado.datos[peer];
  if (!d || !d.dc || d.dc.readyState !== "open") return mostrarError("El canal de archivos no está abierto");
  const ui = crearUIArchivo(peer, archivo.name, archivo.size, true);
  ui.estado.textContent = "En cola…";
  d.cola.push({ archivo, ui });
  procesarCola(peer);
}

async function procesarCola(peer) {
  const d = estado.datos[peer];
  if (!d || d.enviando || !d.cola.length) return;
  const item = d.cola.shift();
  d.enviando = item;
  try {
    await transmitir(d, item);
  } catch (err) {
    marcarInterrumpido(item.ui, peer);
    mostrarError(`Envío interrumpido de ${item.archivo.name}: ${err.message}`);
  }
  d.enviando = null;
  procesarCola(peer);
}

function esperarBuffer(dc) {
  return new Promise((resolver, rechazar) => {
    const listo = () => { limpiar(); resolver(); };
    const cerrado = () => { limpiar(); rechazar(new Error("el canal se cerró")); };
    const limpiar = () => {
      dc.removeEventListener("bufferedamountlow", listo);
      dc.removeEventListener("close", cerrado);
    };
    dc.addEventListener("bufferedamountlow", listo);
    dc.addEventListener("close", cerrado);
  });
}

async function transmitir(d, { archivo, ui }) {
  const dc = d.dc;
  ui.estado.textContent = "Calculando SHA-256…";
  const buffer = await archivo.arrayBuffer();
  const id = nuevoId();
  const hash = await sha256(buffer);
  d.esperandoOk[id] = ui;
  dc.send(JSON.stringify({ t: "inicio", id, nombre: archivo.name, tamano: buffer.byteLength,
                           mime: archivo.type || "application/octet-stream", sha256: hash }));
  const inicio = performance.now();
  for (let pos = 0; pos < buffer.byteLength; pos += FRAGMENTO) {
    if (dc.readyState !== "open") throw new Error("el canal se cerró");
    if (dc.bufferedAmount > BUFFER_ALTO) await esperarBuffer(dc);   // control de flujo
    dc.send(buffer.slice(pos, pos + FRAGMENTO));
    if ((pos / FRAGMENTO) % 32 === 0) {
      const hecho = Math.min(pos + FRAGMENTO, buffer.byteLength);
      ui.barra.value = hecho / buffer.byteLength;
      ui.estado.textContent = `Enviando ${Math.round(100 * hecho / buffer.byteLength)} %`;
    }
  }
  dc.send(JSON.stringify({ t: "fin", id }));
  ui.barra.value = 1;
  const segundos = (performance.now() - inicio) / 1000;
  ui.estado.textContent = `Enviado en ${segundos.toFixed(1)} s · esperando confirmación…`;
}

// ---- recepcion
async function recibirDatos(peer, d, dato) {
  if (typeof dato !== "string") {                  // fragmento binario
    const r = d.recibiendo;
    if (!r) return;
    r.partes.push(dato);
    r.bytes += dato.byteLength;
    if (r.partes.length % 32 === 0 || r.bytes === r.meta.tamano) {
      r.ui.barra.value = r.bytes / r.meta.tamano;
      r.ui.estado.textContent = `Recibiendo ${Math.round(100 * r.bytes / r.meta.tamano)} %`;
    }
    return;
  }
  const m = JSON.parse(dato);
  if (m.t === "inicio") {
    d.recibiendo = { meta: m, partes: [], bytes: 0, ui: crearUIArchivo(peer, m.nombre, m.tamano, false) };
    if (m.tamano === 0) d.recibiendo.ui.barra.value = 1;
  } else if (m.t === "fin") {
    const r = d.recibiendo;
    d.recibiendo = null;
    if (!r) return;
    const blob = new Blob(r.partes, { type: r.meta.mime });
    const hash = r.meta.sha256 ? await sha256(await blob.arrayBuffer()) : null;
    const valido = blob.size === r.meta.tamano && (!r.meta.sha256 || !hash || hash === r.meta.sha256);
    d.dc.send(JSON.stringify({ t: "ok", id: m.id, valido }));
    if (valido) {
      r.ui.estado.textContent = hash ? "Recibido completo · SHA-256 verificado ✓" : "Recibido completo";
      mostrarContenido(r.ui, blob, r.meta);
    } else {
      r.ui.estado.textContent = "Archivo corrupto o incompleto ✗";
      r.ui.estado.className = "error";
      mostrarError(`El archivo ${r.meta.nombre} llegó dañado`);
    }
  } else if (m.t === "ok") {
    const ui = d.esperandoOk[m.id];
    delete d.esperandoOk[m.id];
    if (ui) ui.estado.textContent = m.valido ? "Entregado y verificado por el otro extremo ✓" : "El otro extremo lo recibió dañado ✗";
  }
}

function crearUIArchivo(peer, nombre, bytes, mio) {
  const el = document.createElement("div");
  el.className = "msg" + (mio ? " mio" : "");
  el.innerHTML = `<span class="hora"></span><div class="archivo">
      <span><b class="nombre"></b> · <span class="peso"></span></span>
      <progress max="1" value="0"></progress><span class="sutil est"></span></div>`;
  el.querySelector(".hora").textContent = `${mio ? "Tú" : peer} · ${hora()}`;
  el.querySelector(".nombre").textContent = "📎 " + nombre;
  el.querySelector(".peso").textContent = tamano(bytes);
  agregarAlChat(peer, el);
  return { el, caja: el.querySelector(".archivo"), barra: el.querySelector("progress"), estado: el.querySelector(".est") };
}

function mostrarContenido(ui, blob, meta) {
  const url = URL.createObjectURL(blob);
  let vista = null;
  if (meta.mime.startsWith("image/")) { vista = document.createElement("img"); vista.alt = meta.nombre; }
  else if (meta.mime.startsWith("audio/")) { vista = document.createElement("audio"); vista.controls = true; }
  else if (meta.mime.startsWith("video/")) { vista = document.createElement("video"); vista.controls = true; }
  if (vista) { vista.src = url; ui.caja.appendChild(vista); }
  const a = document.createElement("a");
  a.href = url;
  a.download = meta.nombre;
  a.textContent = "Descargar";
  ui.caja.appendChild(a);
}

function marcarInterrumpido(ui, peer) {
  if (!ui) return;
  ui.estado.textContent = "Transferencia interrumpida ✗";
  ui.estado.className = "error";
  mostrarError(`Transferencia de archivo con ${peer} interrumpida`);
}

// ------------------------------------------------------------------ VIDEOLLAMADA
async function obtenerMedios() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("El navegador bloquea la cámara: abre la página por https://");
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: true, video: { width: { ideal: 640 }, height: { ideal: 480 } } });
  } catch (err) {
    if (err.name === "NotFoundError" || err.name === "OverconstrainedError") {
      mostrarError("No se encontró cámara: la llamada será solo de audio");
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw err;
  }
}
function explicarErrorMedios(err) {
  if (err.name === "NotAllowedError") return "Permiso de cámara/micrófono negado. Actívalo en el candado de la barra de direcciones y vuelve a intentar.";
  if (err.name === "NotFoundError") return "No se encontró cámara ni micrófono en este equipo.";
  if (err.name === "NotReadableError") return "La cámara o el micrófono están siendo usados por otra aplicación.";
  return err.message;
}

function crearPCMedia(peer, local) {
  const pc = new RTCPeerConnection(CONFIG_ICE);
  local.getTracks().forEach((t) => pc.addTrack(t, local));
  pc.ontrack = (e) => {
    $("video-remoto").srcObject = e.streams[0];
    $("video-vacio").hidden = true;
  };
  pc.onicecandidate = (e) => {
    if (e.candidate) enviar({ tipo: "candidato", para: peer, canal: "media", candidato: e.candidate });
  };
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    const nombres = { new: "iniciando", connecting: "conectando…", connected: "conectada (P2P)",
                      disconnected: "conexión inestable", failed: "falló", closed: "cerrada" };
    $("estado-llamada").textContent = `Llamada con ${peer}: ${nombres[s] || s}`;
    if (s === "disconnected") mostrarError(`Conexión inestable con ${peer}`);
    if (s === "failed") terminarLlamada(`No se pudo establecer la llamada con ${peer} (fallo de ICE)`, true);
  };
  $("video-local").srcObject = local;
  return pc;
}

$("boton-llamar").onclick = async () => {
  const peer = estado.elegido;
  if (!peer || estado.llamada) return;
  let local;
  try { local = await obtenerMedios(); }
  catch (err) { return mostrarError(explicarErrorMedios(err)); }
  const pc = crearPCMedia(peer, local);
  estado.llamada = { peer, pc, local, pendientes: [], saliente: true };
  $("estado-llamada").textContent = `Llamando a ${peer}…`;
  agregarSistema(peer, `Llamando a ${peer}…`);
  actualizarBotones();
  try {
    await pc.setLocalDescription(await pc.createOffer());
    enviar({ tipo: "oferta", para: peer, canal: "media", sdp: pc.localDescription });
  } catch (err) {
    terminarLlamada("No se pudo iniciar la llamada: " + err.message, true);
  }
};

async function senalMedia(msg) {
  const peer = msg.de;
  const ll = estado.llamada;
  if (msg.tipo === "oferta") {
    if (ll && ll.peer === peer && ll.saliente) {
      // Ambos llamaron a la vez ("glare"): gana el nombre menor; el otro acepta.
      if (estado.yo < peer) return;
      try { ll.pc.close(); } catch {}
      estado.llamada = null;
      return aceptarLlamada({ ...msg, pendientes: [] }, ll.local);
    }
    if (ll || estado.entrante) {
      enviar({ tipo: "colgar", para: peer, canal: "media", motivo: "ocupado" });
      return;
    }
    estado.entrante = { ...msg, pendientes: [] };
    $("quien-llama").textContent = peer;
    $("llamada-entrante").hidden = false;
    agregarSistema(peer, `Llamada entrante de ${peer}`);
  } else if (msg.tipo === "respuesta") {
    if (ll && ll.peer === peer) {
      await ll.pc.setRemoteDescription(msg.sdp);
      await aplicarPendientes(ll.pc, ll.pendientes);
    }
  } else if (msg.tipo === "candidato") {
    if (ll && ll.peer === peer) {
      if (ll.pc.remoteDescription) await ll.pc.addIceCandidate(msg.candidato).catch(() => {});
      else ll.pendientes.push(msg.candidato);
    } else if (estado.entrante && estado.entrante.de === peer) {
      estado.entrante.pendientes.push(msg.candidato);
    }
  } else if (msg.tipo === "colgar") {
    if (estado.entrante && estado.entrante.de === peer) {
      ocultarEntrante();
      agregarSistema(peer, `Llamada perdida de ${peer}`);
      return;
    }
    if (ll && ll.peer === peer) {
      const textos = { rechazada: `${peer} rechazó la llamada`, ocupado: `${peer} está en otra llamada`,
                       error: `${peer} no pudo usar su cámara o micrófono` };
      terminarLlamada(textos[msg.motivo] || `${peer} colgó`, !!textos[msg.motivo]);
    }
  }
}

async function aceptarLlamada(oferta, localExistente) {
  const peer = oferta.de;
  ocultarEntrante();
  let local = localExistente;
  if (!local) {
    try { local = await obtenerMedios(); }
    catch (err) {
      enviar({ tipo: "colgar", para: peer, canal: "media", motivo: "error" });
      return mostrarError(explicarErrorMedios(err));
    }
  }
  const pc = crearPCMedia(peer, local);
  estado.llamada = { peer, pc, local, pendientes: oferta.pendientes || [], saliente: false };
  elegir(peer);
  try {
    await pc.setRemoteDescription(oferta.sdp);
    await aplicarPendientes(pc, estado.llamada.pendientes);
    await pc.setLocalDescription(await pc.createAnswer());
    enviar({ tipo: "respuesta", para: peer, canal: "media", sdp: pc.localDescription });
    agregarSistema(peer, `Llamada con ${peer} aceptada`);
  } catch (err) {
    terminarLlamada("No se pudo aceptar la llamada: " + err.message, true);
  }
  actualizarBotones();
}

function ocultarEntrante() {
  estado.entrante = null;
  $("llamada-entrante").hidden = true;
}
$("boton-aceptar").onclick = () => estado.entrante && aceptarLlamada(estado.entrante, null);
$("boton-rechazar").onclick = () => {
  if (!estado.entrante) return;
  const peer = estado.entrante.de;
  enviar({ tipo: "colgar", para: peer, canal: "media", motivo: "rechazada" });
  agregarSistema(peer, `Rechazaste la llamada de ${peer}`);
  ocultarEntrante();
};
$("boton-colgar").onclick = () => {
  const ll = estado.llamada;
  if (!ll) return;
  enviar({ tipo: "colgar", para: ll.peer, canal: "media" });
  terminarLlamada("Llamada terminada", false);
};

function terminarLlamada(texto, esError) {
  const ll = estado.llamada;
  estado.llamada = null;
  if (ll) {
    try { ll.pc.close(); } catch {}
    ll.local.getTracks().forEach((t) => t.stop());
    agregarSistema(ll.peer, texto);
  }
  $("video-remoto").srcObject = null;
  $("video-local").srcObject = null;
  $("video-vacio").hidden = false;
  $("estado-llamada").textContent = "Sin llamada";
  for (const [id, txt] of [["boton-micro", "Silenciar micro"], ["boton-camara", "Apagar cámara"]]) {
    $(id).textContent = txt;
    $(id).classList.remove("activo");
  }
  if (esError) mostrarError(texto);
  actualizarBotones();
}

// Silenciar micro / apagar camara: se deshabilita la pista sin renegociar.
function alternarPista(tipo, boton, textoOn, textoOff) {
  const ll = estado.llamada;
  if (!ll) return;
  const pistas = tipo === "audio" ? ll.local.getAudioTracks() : ll.local.getVideoTracks();
  const activar = !pistas[0].enabled;
  pistas.forEach((p) => (p.enabled = activar));
  boton.textContent = activar ? textoOn : textoOff;
  boton.classList.toggle("activo", !activar);
}
$("boton-micro").onclick = (e) => alternarPista("audio", e.target, "Silenciar micro", "Activar micro");
$("boton-camara").onclick = (e) => alternarPista("video", e.target, "Apagar cámara", "Encender cámara");
