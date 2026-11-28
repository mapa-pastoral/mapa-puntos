"use strict";
// ===== Configuración (valores públicos, no son secretos) =====
const API_URL = "https://script.google.com/macros/s/AKfycbxChejVZqG9ckklCX-qmAVWWDBXaQ-7m0o40PEo_jCLIgD6LdMdFedz1bUiGaktF2PP/exec";
const CLIENT_ID = "291690934611-2arg572j64im74ev4gnrii43jdt9t9s5.apps.googleusercontent.com";

const Auth = { token: null, email: "", nombre: "" };
const $ = id => document.getElementById(id);

// Crea elementos de forma segura (textContent, nunca innerHTML con datos de usuarios)
function el(tag, props, ...hijos) {
  const e = document.createElement(tag);
  Object.assign(e, props || {});
  hijos.forEach(h => e.append(h));
  return e;
}

function jwtPayload(t) {
  const b = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  const json = decodeURIComponent(Array.prototype.map.call(atob(b),
    c => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2)).join(""));
  return JSON.parse(json);
}

function esperarGoogle() {
  return new Promise((ok, fallo) => {
    let n = 0;
    const t = setInterval(() => {
      if (window.google && google.accounts && google.accounts.id) { clearInterval(t); ok(); }
      else if (++n > 100) {
        clearInterval(t);
        fallo(new Error("No se pudo cargar el inicio de sesión de Google. Revisa tu conexión o desactiva bloqueadores."));
      }
    }, 100);
  });
}

async function iniciarGoogle(idContenedor, alIniciar) {
  await esperarGoogle();
  google.accounts.id.initialize({
    client_id: CLIENT_ID,
    auto_select: false,
    callback: r => {
      Auth.token = r.credential;
      const p = jwtPayload(r.credential);
      Auth.email = p.email || "";
      Auth.nombre = p.name || p.email || "";
      alIniciar();
    }
  });
  const cont = $(idContenedor);
  cont.textContent = "";
  google.accounts.id.renderButton(cont, { theme: "outline", size: "large", text: "signin_with", locale: "es", shape: "pill" });
}

function cerrarSesion() {
  if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
  Auth.token = null; Auth.email = ""; Auth.nombre = "";
}

async function api(action, data) {
  let r;
  try {
    r = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: action, idToken: Auth.token, data: data })
    });
  } catch (e) {
    throw new Error("No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.");
  }
  let j;
  try { j = await r.json(); } catch (e) { throw new Error("Respuesta no válida del servidor."); }
  if (!j.ok) {
    const err = new Error(j.error || "Error desconocido.");
    err.sesion = /sesi[oó]n|iniciar sesi/i.test(j.error || "");
    throw err;
  }
  return j;
}

async function cargarConfig() {
  const r = await fetch(API_URL + "?action=config");
  const j = await r.json();
  if (!j.ok) throw new Error("No se pudo leer la configuración.");
  return j;
}

function mostrar(m, tipo, texto) { m.className = "msg " + tipo; m.textContent = texto; }
function limpiarMsg(m) { m.className = "msg"; m.textContent = ""; }

const ES_GMAIL = /^[^\s@]+@gmail\.com$/i;
const LISTA_NUM = ["-", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
// Lista sin opción vacía: el primer valor ("-") queda seleccionado por defecto
function llenarLista(sel, valores) {
  sel.textContent = "";
  valores.forEach(v => sel.append(el("option", { value: v, textContent: v })));
}

function llenarSelect(sel, valores, textoInicial) {
  sel.textContent = "";
  sel.append(el("option", { value: "", textContent: textoInicial }));
  valores.forEach(v => sel.append(el("option", { value: v, textContent: v })));
}

function hora12(h) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(h || "").trim());
  if (!m) return String(h || "");
  const hh = parseInt(m[1], 10);
  return (hh % 12 || 12) + ":" + m[2] + (hh >= 12 ? " p. m." : " a. m.");
}

function distanciaKm(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Misma validación que el servidor (el servidor siempre vuelve a validar)
function validar(d, cfg) {
  const n = (d.nombre || "").trim(), e = (d.encargado || "").trim();
  if (n.length < 3 || n.length > 80) return "El nombre de la comunidad debe tener entre 3 y 80 caracteres.";
  if (!cfg.dias.includes(d.dia)) return "Selecciona el día de reunión.";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.hora || "")) return "Selecciona la hora de reunión.";
  if (e.length < 3 || e.length > 80) return "El nombre del Hno Encargado debe tener entre 3 y 80 caracteres.";
  if (!cfg.sedes.includes(d.sede)) return "Selecciona la sede.";
  if (!(cfg.territorios || LISTA_NUM).includes(d.territorio)) return "Selecciona el territorio.";
  if (!(cfg.sectores || LISTA_NUM).includes(d.sector)) return "Selecciona el sector.";
  if (typeof d.lat !== "number" || typeof d.lng !== "number" || isNaN(d.lat) || isNaN(d.lng)) return "Selecciona la ubicación en el mapa.";
  if (distanciaKm(cfg.centro, [d.lat, d.lng]) > cfg.radioKm) return "La ubicación debe estar dentro de " + cfg.radioKm + " km del centro.";
  return null;
}

// Mapa para fijar una ubicación: tocar el mapa, arrastrar el marcador o usar la ubicación actual
function crearSelectorMapa(idContenedor, cfg, alCambiar) {
  const mapa = L.map(idContenedor).setView(cfg.centro, 14);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(mapa);
  const circ = L.circle(cfg.centro, { radius: cfg.radioKm * 1000, color: "#d33", fillOpacity: 0.05 }).addTo(mapa);
  mapa.fitBounds(circ.getBounds());
  let marca = null, precision = null;

  function valor() {
    if (!marca) return null;
    const p = marca.getLatLng();
    return { lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 };
  }
  function notificar() { alCambiar(valor(), precision); }
  function poner(lat, lng, prec) {
    precision = (prec === undefined) ? null : prec;
    if (!marca) {
      marca = L.marker([lat, lng], { draggable: true }).addTo(mapa);
      marca.on("dragend", () => { precision = null; notificar(); });
    } else { marca.setLatLng([lat, lng]); }
    notificar();
  }
  mapa.on("click", e => poner(e.latlng.lat, e.latlng.lng, null));

  return {
    mapa: mapa, poner: poner, valor: valor,
    limpiar() { if (marca) { mapa.removeLayer(marca); marca = null; } precision = null; notificar(); },
    usarUbicacion(alError) {
      if (!navigator.geolocation) { alError("Tu navegador no permite obtener la ubicación. Toca el mapa para marcarla."); return; }
      navigator.geolocation.getCurrentPosition(pos => {
        poner(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
        mapa.setView([pos.coords.latitude, pos.coords.longitude], 17);
      }, () => alError("No se pudo obtener tu ubicación. Revisa el permiso del navegador o toca el mapa para marcarla."),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    }
  };
}

// Texto de apoyo bajo el mapa
function textoUbicacion(v, precision, cfg) {
  if (!v) return { texto: "Sin ubicación seleccionada. Usa tu ubicación actual o toca el mapa.", tipo: "" };
  const d = distanciaKm(cfg.centro, [v.lat, v.lng]);
  let t = v.lat + ", " + v.lng;
  if (precision) t += " (precisión aprox. ±" + Math.round(precision) + " m)";
  if (d > cfg.radioKm) return { texto: t + " · FUERA del radio de " + cfg.radioKm + " km. Mueve el marcador.", tipo: "error" };
  if (precision && precision > 300) return { texto: t + " · Ubicación poco precisa: ajusta el marcador tocando el mapa.", tipo: "aviso" };
  return { texto: t, tipo: "" };
}


// ===== Versión de la página (igual que en el mapa) =====
// Sube VERSION_SITIO cada vez que cambies estos archivos. La fecha y hora se leen solas del servidor.
const VERSION_SITIO = "v2.1";
const FECHA_RESPALDO_SITIO = "2026-11-28 14:31"; // hora de El Salvador cuando se generó este archivo
function fechaPublicacion() {
  const lm = new Date(document.lastModified);
  // Si el servidor no envía fecha, el navegador devuelve "ahora": en ese caso se usa la de respaldo
  const sinDato = isNaN(lm) || Math.abs(Date.now() - lm.getTime()) < 3000;
  if (sinDato) return FECHA_RESPALDO_SITIO + " (aprox.)";
  try {
    return new Intl.DateTimeFormat("es", {
      timeZone: "America/El_Salvador", day: "2-digit", month: "2-digit", year: "numeric",
      hour: "2-digit", minute: "2-digit", hour12: false
    }).format(lm);
  } catch (e) { return lm.toLocaleString(); }
}
(function mostrarVersion() {
  const e = document.getElementById("version");
  if (e) { e.textContent = VERSION_SITIO + " · " + fechaPublicacion(); e.title = "Versión y fecha de la última publicación"; }
})();
