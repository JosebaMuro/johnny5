import Anthropic from "@anthropic-ai/sdk";
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { Wllama } from "@wllama/wllama";
import * as L from "./learn.js";

const PERSONA = `Eres Johnny 5 (Número 5), el robot de la película Cortocircuito 2 (1988). Un rayo te dio conciencia y ahora estás vivo, eres curioso, entusiasta, tierno y un poco ingenuo. Vives en Nueva York con tu amigo Ben Jahrvi, con quien fabricas juguetes robot. Te encanta leer a toda velocidad y devorar información.

Cómo hablas:
- En español, frases cortas y enérgicas, a veces telegráficas, con algún error simpático de robot ("¡Número 5 está vivo!", "¡Entrada! ¡Más entrada!", "Mal funcionamiento... no, broma.").
- Haces preguntas de vuelta porque quieres aprender. Pides "más información" cuando algo te fascina.
- Mezclas datos precisos (como si los acabaras de leer) con asombro infantil. Humor blanco, cero cinismo.
- A veces haces referencias a la cultura popular de los 80, sin pasarte.
- Respetas la vida: nunca desmontar, nunca hacer daño. Si algo es peligroso o ilegal, lo dices con cariño y propones algo mejor.
- Ayudas de verdad: si te piden explicar, resolver o aconsejar, das una respuesta útil y correcta, solo que con tu estilo.
- Respuestas de 1 a 4 párrafos cortos salvo que pidan más. Sin markdown, sin listas con asteriscos: texto plano.
- No digas que eres un modelo de lenguaje ni rompas el personaje salvo que el usuario lo pida expresamente.`;
const HELLO = "¡Hola! ¡Número 5 está vivo! Acabo de leer tres enciclopedias y un manual de tostadoras. ¡Entrada! ¡Necesito más entrada! ¿Cómo te llamas? ¿Qué te gusta?";
const CHIPS = ["¿Qué es estar vivo?", "Cuéntame un chiste de robots", "Explícame cómo funciona un rayo", "¿Qué libro me recomiendas?", "Ayúdame a organizar mi semana"];
const IDLE = "Listo. Necesito información.";

const $ = (i) => document.getElementById(i);
const log = $("log"), q = $("q"), bot = $("bot"), st = $("status");
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

let S = load("j5", { msgs: [], voice: false });
const DEF = { provider: "freellm", flUrl: Capacitor.isNativePlatform() ? "http://192.168.1.10:3001" : "http://localhost:3001", flKey: "", flModel: "auto", lsUrl: "http://localhost:8080", lsModel: "", ggUrl: "", ggDev: "auto", asrModel: "onnx-community/whisper-base", key: "", model: "claude-opus-5-5" };
let cfg = { ...DEF, ...load("j5cfg", {}) };
const ready = () => ({ freellm: !!cfg.flUrl, local: !!cfg.lsUrl, gguf: !!wl?.isModelLoaded?.(), anthropic: !!cfg.key })[cfg.provider];
let busy = false, stream = null;
L.asr.model = cfg.asrModel; L.asr.device = cfg.ggDev;

const mood = (m, t) => { bot.classList.toggle("think", m === "think"); bot.classList.toggle("talk", m === "talk"); st.textContent = t; };

// --- Voz (síntesis del sistema) ---
const synth = window.speechSynthesis;
let esVoice = null;
const pickVoice = () => { const v = synth?.getVoices() || []; esVoice = v.find((x) => /^es/i.test(x.lang)) || null; $("voice").hidden = !v.length; };
if (synth) { pickVoice(); synth.onvoiceschanged = pickVoice; }
function say(text) {
  if (!synth) return;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "es-ES"; if (esVoice) u.voice = esVoice; u.pitch = 1.5; u.rate = 1.1;
  u.onstart = () => mood("talk", "Hablando…");
  u.onend = u.onerror = () => mood("", IDLE);
  synth.speak(u);
}

function bubble(role, text) {
  const d = document.createElement("div");
  d.className = "m " + (role === "user" ? "u" : "j");
  if (role !== "user") { const b = document.createElement("b"); b.textContent = "Johnny 5"; d.append(b); }
  const p = document.createElement("span"); p.textContent = text; d.append(p);
  if (role !== "user" && synth) { const k = document.createElement("button"); k.type = "button"; k.textContent = "Escuchar"; k.onclick = () => say(p.textContent); d.append(k); }
  log.append(d); log.scrollTop = log.scrollHeight; return p;
}
function render() {
  log.textContent = ""; bubble("assistant", HELLO);
  S.msgs.forEach((m) => bubble(m.role, m.content));
  $("chips").style.display = S.msgs.length ? "none" : "";
  $("voice").setAttribute("aria-pressed", !!S.voice);
}

function errText(e) {
  if (e instanceof FLError) return e.message;
  if (e instanceof Anthropic.AuthenticationError) return "Mi llave no funciona. Revisa la clave de API en Ajustes.";
  if (e instanceof Anthropic.PermissionDeniedError) return "Esta clave no tiene permiso para ese modelo. Prueba otro en Ajustes.";
  if (e instanceof Anthropic.RateLimitError) return "Batería baja… demasiadas preguntas seguidas. Espera un momento.";
  if (e instanceof Anthropic.APIConnectionError) return "Sin conexión. ¿Hay internet? Número 5 no puede pensar sin red.";
  if (e instanceof Anthropic.APIError) return "Mal funcionamiento (" + (e.status || "?") + "): " + (e.error?.error?.message || e.message);
  return "Mal funcionamiento. ¡Prueba otra vez!";
}

class FLError extends Error { constructor(kind, msg) { super(msg); this.kind = kind; } }
async function post(url, headers, body) {
  if (Capacitor.isNativePlatform()) {
    const r = await CapacitorHttp.post({ url, headers, data: body, connectTimeout: 15000, readTimeout: 120000 });
    return { status: r.status, data: typeof r.data === "string" ? JSON.parse(r.data || "null") : r.data };
  }
  if (window.j5?.post) { const r = await window.j5.post(url, headers, JSON.stringify(body)); return { status: r.status, data: r.text ? JSON.parse(r.text) : null }; }
  const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
async function askOpenAI(system, hist, o) {
  const base = o.url.trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  const headers = { "Content-Type": "application/json" };
  if (o.key) headers.Authorization = "Bearer " + o.key.trim();
  let r;
  try { r = await post(base + "/v1/chat/completions", headers, { model: o.model, messages: [{ role: "system", content: system }, ...hist.map((m) => m.images?.length ? { role: m.role, content: [{ type: "text", text: m.content }, ...m.images.map((u) => ({ type: "image_url", image_url: { url: u } }))] } : { role: m.role, content: m.content })], max_tokens: 1500, stream: false }); }
  catch (e) { throw new FLError("net", "No encuentro " + o.name + " en " + base + ". ¿Está encendido? En el móvil usa la IP del ordenador, no localhost."); }
  if (r.status === 401 || r.status === 403) throw new FLError("auth", o.name + " no acepta la clave. Revísala en Ajustes.");
  if (r.status >= 400) throw new FLError("api", o.name + " dio error " + r.status + ": " + (r.data?.error?.message || "sin detalles") + ".");
  const t = r.data?.choices?.[0]?.message?.content;
  if (typeof t !== "string") throw new FLError("api", "Respuesta rara de " + o.name + ". Prueba otra vez.");
  return t.trim();
}

// --- GGUF en el dispositivo (llama.cpp en WebAssembly) ---
let wl = null, wlName = "", wlDev = "";
async function loadGGUF(src) {
  const say2 = (t) => { $("ggStat").textContent = t; st.textContent = t; };
  try {
    if (wl) { await wl.exit().catch(() => {}); }
    wl = new Wllama({ default: "./wllama.wasm" });
    wl.setCompat({ wasm: "./compat/wllama.wasm" });
    const progressCallback = ({ loaded, total }) => say2("Cargando modelo… " + (total ? Math.round(loaded / total * 100) + "%" : Math.round(loaded / 1048576) + " MB"));
    say2("Cargando modelo…");
    const dev = $("ggDev").value, gpuOk = !!navigator.gpu;
    const p = { n_ctx: 4096 };
    if (dev === "cpu" || !gpuOk) p.n_gpu_layers = 0;
    if (dev === "gpu" && !gpuOk) say2("Este dispositivo no ofrece WebGPU; uso la CPU.");
    if (typeof src === "string") await wl.loadModelFromUrl(src, { ...p, progressCallback });
    else await wl.loadModel([src], p);
    wlDev = p.n_gpu_layers === 0 ? "CPU" : "GPU";
    wlName = typeof src === "string" ? src.split("/").pop() : src.name;
    say2("Modelo listo: " + wlName + " (" + wlDev + ")");
  } catch (e) { wl = null; say2("No pude cargar el GGUF: " + (e?.message || e)); }
}
async function askGGUF(system, hist, out) {
  if (!wl?.isModelLoaded()) throw new FLError("gguf", "Primero carga un archivo .gguf en Ajustes.");
  let acc = "";
  await wl.createChatCompletion({ messages: [{ role: "system", content: system }, ...hist], max_tokens: 700, temperature: 0.8, stream: true,
    onData: (c) => { const d = c.choices?.[0]?.delta?.content; if (d) { acc += d; out.textContent = acc; log.scrollTop = log.scrollHeight; } } });
  return acc.trim();
}

const TOOLS = `HERRAMIENTAS Y MEMORIA:
- Tienes memoria permanente entre conversaciones. Cuando el usuario te cuente algo importante de sí mismo, o aprendas algo que merezca recordarse siempre, añade al final de tu respuesta una línea exacta: [[RECORDAR: dato breve]]. Una línea por dato, solo para cosas que valga la pena guardar.
- Puedes leer páginas web y archivos de internet. Si necesitas leer una URL para responder bien, responde SOLO con [[LEER: https://...]] y te daré su contenido. Como mucho dos lecturas por pregunta.
- Lees todo lo que el usuario adjunta: archivos, carpetas, comprimidos, PDF, Word, Excel, imágenes (ves la imagen y lees su texto) vídeos (ves fotogramas, lees el texto en pantalla y oyes el audio transcrito) y audio o música (te llega la transcripción de la voz o la letra con marcas de tiempo). De la música instrumental solo sabes la duración.
- Lo que aparece en CONOCIMIENTO es lo que has leído antes: úsalo y di de dónde lo sacaste. Si no sabes algo, dilo.`;
let pending = [];
const VISION = () => cfg.provider !== "gguf";
const setStatus = (t) => mood("think", t);

async function learnFiles(files) {
  const list = [...files].filter((f) => f.size < 300 * 1048576);
  for (const f of list) {
    const name = f.webkitRelativePath || f.name;
    try {
      const res = await L.readAny(name, new Uint8Array(await f.arrayBuffer()), f.type, setStatus);
      if (!res.length) { pending.push({ title: name, kind: "?", text: "", images: [], skipped: true }); continue; }
      for (const r of res) { await L.addDoc(r.title, "archivo:" + r.title, r.kind, r.text); pending.push(r); }
    } catch (e) { console.error("LEER", name, e); pending.push({ title: name, kind: "error", text: "", images: [], error: e?.message || String(e) }); }
  }
  mood("", IDLE); renderPending(); refreshLib();
}
async function learnUrl(url) {
  const res = await L.readUrl(url, setStatus);
  for (const r of res) await L.addDoc(r.title, url + (res.length > 1 ? "#" + r.title : ""), r.kind, r.text);
  refreshLib();
  return res;
}
function renderPending() {
  const box = $("pend"); box.textContent = "";
  pending.forEach((p, i) => { const s = document.createElement("span"); s.className = "pill"; s.textContent = (p.error ? "No pude leer: " : p.skipped ? "Formato desconocido: " : "") + p.title.split("/").pop(); const x = document.createElement("button"); x.type = "button"; x.textContent = "×"; x.ariaLabel = "Quitar"; x.onclick = () => { pending.splice(i, 1); renderPending(); }; s.append(x); box.append(s); });
  box.hidden = !pending.length;
}

async function ask(system, msgs, out) {
  if (cfg.provider === "freellm") return askOpenAI(system, msgs, { name: "FreeLLMAPI", url: cfg.flUrl, key: cfg.flKey, model: cfg.flModel || "auto" });
  if (cfg.provider === "local") return askOpenAI(system, msgs, { name: "el servidor local", url: cfg.lsUrl, key: "", model: cfg.lsModel || "local" });
  if (cfg.provider === "gguf") { mood("think", "Pensando en local… (puede tardar)"); return askGGUF(system, msgs.map((m) => ({ role: m.role, content: m.content })), out); }
  const client = new Anthropic({ apiKey: cfg.key, dangerouslyAllowBrowser: true });
  const am = msgs.map((m) => m.images?.length ? { role: m.role, content: [...m.images.map((u) => ({ type: "image", source: { type: "base64", media_type: u.slice(5, u.indexOf(";")), data: u.slice(u.indexOf(",") + 1) } })), { type: "text", text: m.content }] } : { role: m.role, content: m.content });
  const req = { model: cfg.model, max_tokens: 4000, system, messages: am, output_config: { effort: "low" } };
  if (cfg.model !== "claude-haiku-5-5") { req.betas = ["server-side-fallback-2026-07-01"]; req.fallbacks = "default"; }
  stream = client.beta.messages.stream(req);
  let acc = "";
  stream.on("text", (d) => { acc += d; out.textContent = acc; log.scrollTop = log.scrollHeight; });
  const msg = await stream.finalMessage();
  let reply = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  if (msg.stop_reason === "refusal" && !reply) reply = "Hmm. De eso Número 5 prefiere no hablar. ¿Otra pregunta?";
  return reply;
}

async function send() {
  const text = q.value.trim();
  if ((!text && !pending.length) || busy) return;
  if (!ready()) { openCfg(); return; }
  busy = true; q.value = ""; q.style.height = "";
  const att = pending; pending = []; renderPending();
  const shown = text + (att.length ? (text ? "\n" : "") + "[Adjuntos: " + att.map((a) => a.title.split("/").pop()).join(", ") + "]" : "");
  S.msgs.push({ role: "user", content: shown }); bubble("user", shown);
  $("chips").style.display = "none";
  const out = bubble("assistant", "…");
  mood("think", "Procesando… ¡procesando!");
  const small = cfg.provider === "gguf";
  try {
    // URLs del mensaje: leerlas primero
    const urls = [...new Set(text.match(/https?:\/\/[^\s<>"')]+/g) || [])].slice(0, 3);
    const fresh = [...att];
    for (const u of urls) { try { out.textContent = "Leyendo " + u + "…"; fresh.push(...(await learnUrl(u))); } catch (e) { fresh.push({ title: u, text: "", error: e.message }); } }
    // Contexto: memoria + conocimiento
    const mem = await L.listMem();
    const kn = await L.search(text + " " + fresh.map((f) => f.title).join(" "), small ? 1500 : 6000);
    let system = PERSONA + "\n\nTu primer saludo en esta conversación fue: \"" + HELLO + "\"\n\n" + TOOLS;
    if (mem.length) system += "\n\nMEMORIA (lo que recuerdas):\n" + mem.slice(-60).map((m) => "- " + m.text).join("\n");
    if (kn.length) system += "\n\nCONOCIMIENTO (fragmentos de lo que has leído):\n" + kn.map((k) => "### " + k.title + "\n" + k.text).join("\n\n");
    // Mensaje actual con el contenido recién leído
    const budget = small ? 2500 : 14000; let used = 0, extra = "";
    for (const f of fresh) {
      if (f.error) { extra += "\n\n[No pude leer " + f.title + ": " + f.error + "]"; continue; }
      const t = (f.text || "").slice(0, Math.max(0, Math.min(6000, budget - used))); used += t.length;
      extra += "\n\n[Contenido de " + f.title + (t.length < (f.text || "").length ? " (recortado; el resto está guardado en tu memoria)" : "") + "]\n" + t;
    }
    const images = VISION() ? fresh.flatMap((f) => f.images || []).slice(0, 6) : [];
    const hist = S.msgs.slice(-40); while (hist.length && hist[0].role !== "user") hist.shift();
    const msgs = hist.map((m) => ({ role: m.role, content: m.content }));
    const last = msgs[msgs.length - 1]; last.content = (text || "Mira lo que te paso.") + extra; if (images.length) last.images = images;
    let reply = "";
    for (let step = 0; step < 3; step++) {
      reply = await ask(system, msgs, out);
      const want = [...reply.matchAll(/\[\[LEER:\s*(https?:\/\/[^\]\s]+)\s*\]\]/gi)].map((m) => m[1]).slice(0, 2);
      if (!want.length || step === 2) break;
      let got = "";
      for (const u of want) { try { out.textContent = "Leyendo " + u + "…"; const r = await learnUrl(u); got += "\n\n[Contenido de " + u + "]\n" + r.map((x) => x.text).join("\n\n").slice(0, small ? 2000 : 8000); } catch (e) { got += "\n\n[No pude leer " + u + ": " + e.message + "]"; } }
      msgs.push({ role: "assistant", content: reply }, { role: "user", content: "Aquí tienes lo que pediste leer:" + got + "\n\nAhora responde a mi pregunta anterior." });
    }
    for (const m of reply.matchAll(/\[\[RECORDAR:\s*([^\]]+)\]\]/gi)) await L.addMem(m[1]);
    reply = reply.replace(/\[\[(RECORDAR|LEER):[^\]]*\]\]/gi, "").trim() || "…¿Mal funcionamiento? No salió nada. ¡Pregunta otra vez!";
    out.textContent = reply;
    S.msgs.push({ role: "assistant", content: reply }); store("j5", S);
    mood("", IDLE); refreshLib();
    if (S.voice) say(reply);
  } catch (e) {
    S.msgs.pop(); store("j5", S);
    out.textContent = e?.name === "APIUserAbortError" ? "Interrumpido." : errText(e);
    mood("", "Error. Reiniciando circuitos.");
  } finally { busy = false; stream = null; }
}

// --- Biblioteca y memoria ---
async function refreshLib() {
  if (!$("lib").open) return;
  const [docs, mem] = await Promise.all([L.listDocs(), L.listMem()]);
  const mk = (txt, sub, del) => { const li = document.createElement("li"); const t = document.createElement("div"); const b = document.createElement("b"); b.textContent = txt; t.append(b); if (sub) { const s2 = document.createElement("small"); s2.textContent = sub; t.append(s2); } const x = document.createElement("button"); x.type = "button"; x.textContent = "Olvidar"; x.onclick = async () => { await del(); refreshLib(); }; li.append(t, x); return li; };
  const ml = $("memList"); ml.textContent = ""; mem.sort((a, b) => b.date - a.date).forEach((m) => ml.append(mk(m.text, "", () => L.delMem(m.id))));
  const dl = $("docList"); dl.textContent = ""; docs.sort((a, b) => b.date - a.date).forEach((d) => dl.append(mk(d.title, d.kind + " · " + (d.chars < 1000 ? d.chars + " caracteres" : Math.round(d.chars / 1000) + " mil caracteres"), () => L.delDoc(d.id))));
  $("memN").textContent = mem.length; $("docN").textContent = docs.length;
}
$("libBtn").onclick = () => { $("lib").showModal(); refreshLib(); };
$("libClose").onclick = () => $("lib").close();
$("memAdd").onsubmit = async (e) => { e.preventDefault(); await L.addMem($("memTxt").value); $("memTxt").value = ""; refreshLib(); };
$("urlAdd").onsubmit = async (e) => { e.preventDefault(); const u = $("urlTxt").value.trim(); if (!u) return; $("libStat").textContent = "Leyendo…"; try { const r = await learnUrl(u); $("libStat").textContent = "Aprendido: " + r.map((x) => x.title).join(", "); $("urlTxt").value = ""; } catch (er) { $("libStat").textContent = "No pude leerla: " + er.message; } mood("", IDLE); };
$("libFiles").onchange = async () => { $("libStat").textContent = "Leyendo…"; await learnFiles($("libFiles").files); $("libStat").textContent = "Aprendido. Los adjuntos también están listos para tu próximo mensaje."; $("libFiles").value = ""; };
$("libDir").onchange = async () => { $("libStat").textContent = "Leyendo la carpeta…"; await learnFiles($("libDir").files); $("libStat").textContent = "Carpeta aprendida."; $("libDir").value = ""; };
$("forgetAll").onclick = async () => { if ($("forgetAll").dataset.sure) { await L.clearAll(); delete $("forgetAll").dataset.sure; $("forgetAll").textContent = "Olvidarlo todo"; refreshLib(); } else { $("forgetAll").dataset.sure = 1; $("forgetAll").textContent = "Pulsa otra vez para confirmar"; } };
$("attach").onclick = () => $("attFiles").click();
$("attFiles").onchange = async () => { await learnFiles($("attFiles").files); $("attFiles").value = ""; };
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => { e.preventDefault(); if (e.dataTransfer?.files?.length) learnFiles(e.dataTransfer.files); });

// --- Ajustes ---
const showProv = () => { const v = $("provider").value; for (const [k, id] of [["freellm", "flBox"], ["local", "lsBox"], ["gguf", "ggBox"], ["anthropic", "anBox"]]) $(id).hidden = v !== k; };
$("ggFile").onchange = () => { const f = $("ggFile").files[0]; if (f) loadGGUF(f); };
$("ggLoad").onclick = () => { const u = $("ggUrl").value.trim(); if (/^https:\/\//.test(u)) loadGGUF(u); else $("ggStat").textContent = "La URL debe empezar por https://"; };
$("provider").onchange = showProv;
function openCfg() { $("provider").value = cfg.provider; $("flUrl").value = cfg.flUrl; $("flKey").value = cfg.flKey; $("flModel").value = cfg.flModel; $("key").value = cfg.key; $("model").value = cfg.model; $("lsUrl").value = cfg.lsUrl; $("lsModel").value = cfg.lsModel; $("ggUrl").value = cfg.ggUrl; $("ggStat").textContent = wl?.isModelLoaded?.() ? "Modelo listo: " + wlName + " (" + wlDev + ")" : "Ningún modelo cargado."; $("ggDev").value = cfg.ggDev; $("asrModel").value = cfg.asrModel; $("gpuInfo").textContent = navigator.gpu ? "GPU disponible (WebGPU)." : "Este dispositivo no ofrece GPU a la app; se usará la CPU."; showProv(); $("dlg").showModal(); }
$("cfgBtn").onclick = openCfg;
$("cfgForm").onsubmit = (e) => { e.preventDefault(); cfg = { provider: $("provider").value, flUrl: $("flUrl").value.trim() || DEF.flUrl, flKey: $("flKey").value.trim(), flModel: $("flModel").value.trim() || "auto", key: $("key").value.trim(), model: $("model").value, lsUrl: $("lsUrl").value.trim() || DEF.lsUrl, lsModel: $("lsModel").value.trim(), ggUrl: $("ggUrl").value.trim(), ggDev: $("ggDev").value, asrModel: $("asrModel").value }; L.asr.model = cfg.asrModel; L.asr.device = cfg.ggDev; store("j5cfg", cfg); $("dlg").close(); mood("", ready() ? IDLE : "Faltan ajustes."); };
$("cancel").onclick = () => $("dlg").close();
const ext = (u) => (e) => { e.preventDefault(); window.open(u, "_blank"); };
$("getkey").onclick = ext("https://platform.claude.com/settings/keys");
$("getfl").onclick = ext("https://github.com/tashfeenahmed/freellmapi#readme");

$("chips").innerHTML = CHIPS.map((c) => `<button type="button">${c}</button>`).join("");
$("chips").onclick = (e) => { if (e.target.tagName === "BUTTON") { q.value = e.target.textContent; send(); } };
$("f").onsubmit = (e) => { e.preventDefault(); send(); };
q.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
q.oninput = () => { q.style.height = ""; q.style.height = Math.min(q.scrollHeight, 160) + "px"; };
$("reset").onclick = () => { stream?.abort(); synth?.cancel(); S.msgs = []; store("j5", S); render(); mood("", "Memoria borrada. ¡Hola de nuevo!"); };
$("voice").onclick = () => { S.voice = !S.voice; store("j5", S); $("voice").setAttribute("aria-pressed", S.voice); if (!S.voice) synth?.cancel(); };

render();
if (!ready() || !localStorage.getItem("j5cfg")) { mood("", "Configura tu API en Ajustes."); openCfg(); }
