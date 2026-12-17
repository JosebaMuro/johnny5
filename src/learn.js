// Memoria persistente y lectores de Johnny 5
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { unzipSync, gunzipSync, strFromU8 } from "fflate";

// ---------- Almacén (IndexedDB) ----------
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open("johnny5", 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("docs", { keyPath: "id" }); d.createObjectStore("mem", { keyPath: "id" }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
const tx = async (store, mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(store, mode); const s = t.objectStore(store); const out = fn(s); t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error); }); };
const all = (store) => tx(store, "readonly", (s) => s.getAll());
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

export const listDocs = () => all("docs");
export const listMem = () => all("mem");
export const delDoc = (id) => tx("docs", "readwrite", (s) => s.delete(id));
export const delMem = (id) => tx("mem", "readwrite", (s) => s.delete(id));
export const clearAll = async () => { await tx("docs", "readwrite", (s) => s.clear()); await tx("mem", "readwrite", (s) => s.clear()); };
export async function addMem(text) {
  text = text.trim().slice(0, 500); if (!text) return;
  const m = await listMem(); if (m.some((x) => norm(x.text) === norm(text))) return;
  await tx("mem", "readwrite", (s) => s.put({ id: uid(), text, date: Date.now() }));
}
function chunk(text, size = 1200) {
  const out = []; const paras = text.replace(/\r/g, "").split(/\n{2,}/);
  let cur = "";
  for (const p of paras) { if ((cur + "\n\n" + p).length > size && cur) { out.push(cur.trim()); cur = ""; } if (p.length > size) { for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size)); } else cur += (cur ? "\n\n" : "") + p; }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
export async function addDoc(title, source, kind, text) {
  text = (text || "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return null;
  const docs = await listDocs(); const old = docs.find((d) => d.source === source);
  const doc = { id: old?.id || uid(), title, source, kind, date: Date.now(), chars: text.length, chunks: chunk(text) };
  await tx("docs", "readwrite", (s) => s.put(doc));
  return doc;
}

// ---------- Búsqueda en lo aprendido ----------
const STOP = new Set("que de la el en y a los las del se por un una con no es para al lo como mas pero sus le ya o este si porque esta entre cuando muy sin sobre tambien me hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos e esto mi antes algunos unos yo otro otras otra tanto esa estos mucho quienes nada muchos cual poco ella estar estas algunas algo nosotros tu te ti the and of to in is it that for on with as are was this be what how".split(" "));
const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const toks = (s) => norm(s).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 2 && !STOP.has(w));
export async function search(query, maxChars = 6000) {
  const q = [...new Set(toks(query))]; if (!q.length) return [];
  const docs = await listDocs(); const items = [];
  for (const d of docs) d.chunks.forEach((c, i) => items.push({ d, c, i, t: toks(d.title + " " + c) }));
  const df = {}; for (const w of q) df[w] = items.filter((it) => it.t.includes(w)).length;
  const N = items.length || 1;
  for (const it of items) { let s = 0; const len = it.t.length || 1; for (const w of q) { const tf = it.t.filter((x) => x === w).length; if (tf) s += (tf / (tf + 1.2 * (0.25 + 0.75 * len / 200))) * Math.log(1 + (N - df[w] + 0.5) / (df[w] + 0.5)); } it.s = s; }
  const top = items.filter((it) => it.s > 0).sort((a, b) => b.s - a.s);
  const out = []; let used = 0;
  for (const it of top) { if (used + it.c.length > maxChars) break; out.push({ title: it.d.title, source: it.d.source, text: it.c }); used += it.c.length; }
  return out;
}

// ---------- Lectores ----------
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|yaml|yml|ini|cfg|conf|log|js|mjs|ts|tsx|jsx|py|java|kt|c|h|cpp|hpp|cs|go|rs|rb|php|sh|bat|ps1|sql|css|scss|tex|srt|vtt|rtf|toml|gradle|swift|lua|r|m|pl|dart)$/i;
const IMG_EXT = /\.(png|jpe?g|gif|webp|bmp|tiff?)$/i;
const VID_EXT = /\.(mp4|webm|mov|mkv|m4v|ogv|avi)$/i;
const AUD_EXT = /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba|wma|amr|3gp)$/i;

// ---------- Transcripción de voz (Whisper, en el dispositivo) ----------
export const asr = { model: "onnx-community/whisper-base", device: "auto" };
let asrP = null, asrKey = "";
async function getASR(onStatus) {
  const key = asr.model + "|" + asr.device;
  if (asrP && asrKey === key) return asrP;
  asrKey = key;
  asrP = (async () => {
    const T = await import("@huggingface/transformers");
    const base = new URL("../ort/", import.meta.url).href;
    T.env.backends.onnx.wasm.wasmPaths = { mjs: base + "ort-wasm-simd-threaded.asyncify.mjs", wasm: base + "ort-wasm-simd-threaded.asyncify.wasm" };
    T.env.allowLocalModels = false;
    const gpu = asr.device !== "cpu" && !!navigator.gpu && !!(await navigator.gpu.requestAdapter().catch(() => null));
    const files = {};
    const progress_callback = (p) => { if (p.status === "progress" && p.total) { files[p.file] = [p.loaded, p.total]; const v = Object.values(files); const l = v.reduce((a, x) => a + x[0], 0), t = v.reduce((a, x) => a + x[1], 0); onStatus?.("Descargando el oído (solo la primera vez)… " + Math.round(l / t * 100) + "% de " + Math.round(t / 1048576) + " MB"); } };
    onStatus?.("Preparando el oído…");
    try { return await T.pipeline("automatic-speech-recognition", asr.model, { device: gpu ? "webgpu" : "wasm", dtype: gpu ? "fp32" : "q8", progress_callback }); }
    catch (e) { if (!gpu) throw e; return T.pipeline("automatic-speech-recognition", asr.model, { device: "wasm", dtype: "q8", progress_callback }); }
  })();
  asrP.catch(() => { asrP = null; });
  return asrP;
}
async function decodeAudio(u8) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC({ sampleRate: 16000 });
  try {
    const buf = await ctx.decodeAudioData(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
    const n = buf.length, ch = buf.numberOfChannels, out = new Float32Array(n);
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) out[i] += d[i] / ch; }
    return { pcm: out, dur: buf.duration };
  } finally { ctx.close?.(); }
}
const asrErr = (e) => /fetch|network/i.test(e?.message || "") ? "no pude descargar el modelo de voz; hace falta internet la primera vez" : (e?.message || String(e));
const fmtT = (s) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
export async function transcribe(u8, onStatus) {
  if (asr.model === "off") return { text: "", dur: 0, off: true };
  let a; try { a = await decodeAudio(u8); } catch { return { text: "", dur: 0, noAudio: true }; }
  let peak = 0; for (let i = 0; i < a.pcm.length; i += 97) peak = Math.max(peak, Math.abs(a.pcm[i]));
  if (peak < 0.003) return { text: "", dur: a.dur, silent: true };
  const pcm = a.pcm.length > 16000 * 3600 ? a.pcm.subarray(0, 16000 * 3600) : a.pcm;
  const t = await getASR(onStatus);
  onStatus?.("Escuchando… (" + fmtT(a.dur) + " de audio)");
  const r = await t(pcm, { chunk_length_s: 30, stride_length_s: 5, return_timestamps: true, task: "transcribe" });
  const text = r.chunks?.length ? r.chunks.map((c) => "[" + fmtT(c.timestamp?.[0] || 0) + "] " + c.text.trim()).join("\n") : (r.text || "").trim();
  return { text, dur: a.dur };
}
const audioNote = (tr) => tr.off ? "\n(La transcripción de voz está desactivada en Ajustes.)" : tr.noAudio ? "\n(Sin pista de audio que pueda decodificar.)" : tr.silent ? "\n(El audio está en silencio.)" : tr.text ? "\nTranscripción del audio (voz o letra de la canción):\n" + tr.text : "\n(No se entiende ninguna voz: puede ser música instrumental.)";
const dec = (u8) => new TextDecoder("utf-8").decode(u8);
const xmlText = (xml) => { const d = new DOMParser().parseFromString(xml, "application/xml"); return (d.documentElement?.textContent || "").replace(/\s+\n/g, "\n"); };
export function htmlText(html) {
  const d = new DOMParser().parseFromString(html, "text/html");
  d.querySelectorAll("script,style,noscript,svg,nav,footer,iframe,form").forEach((e) => e.remove());
  d.querySelectorAll("p,div,br,li,h1,h2,h3,h4,h5,h6,tr,section,article").forEach((e) => e.append("\n"));
  return { title: d.title?.trim() || "", text: (d.body?.textContent || "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim() };
}
async function pdfText(u8) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../pdf.worker.min.mjs", import.meta.url).href;
  const doc = await pdfjs.getDocument({ data: u8 }).promise; let out = "";
  for (let p = 1; p <= doc.numPages; p++) { const tc = await (await doc.getPage(p)).getTextContent(); out += tc.items.map((i) => i.str + (i.hasEOL ? "\n" : " ")).join("") + "\n\n"; }
  return out;
}
let ocrW = null;
export async function ocr(blob, onStatus) {
  const T0 = await import("tesseract.js"); const T = T0.createWorker ? T0 : T0.default;
  if (!ocrW) {
    onStatus?.("Preparando los ojos (OCR)…");
    const base = new URL("../ocr/", import.meta.url).href;
    ocrW = await T.createWorker(["spa", "eng"], 1, { workerPath: base + "worker.min.js", corePath: base + "core", langPath: base + "lang", workerBlobURL: false });
  }
  const r = await ocrW.recognize(blob);
  return r.data.text || "";
}
export function videoFrames(blob, max = 8) {
  return new Promise((res, rej) => {
    const v = document.createElement("video"); v.muted = true; v.preload = "auto"; v.src = URL.createObjectURL(blob);
    const frames = []; const c = document.createElement("canvas");
    v.onerror = () => rej(new Error("No puedo abrir este vídeo (formato no soportado)."));
    v.onloadedmetadata = async () => {
      const dur = isFinite(v.duration) ? v.duration : 0; const n = Math.max(1, Math.min(max, Math.ceil(dur / 5)));
      const w = Math.min(1024, v.videoWidth || 640); c.width = w; c.height = Math.round(w * (v.videoHeight || 360) / (v.videoWidth || 640));
      for (let i = 0; i < n; i++) {
        const t = dur ? (dur * (i + 0.5)) / n : 0;
        await new Promise((r2) => { v.onseeked = r2; v.currentTime = t; setTimeout(r2, 4000); });
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        frames.push({ t, url: c.toDataURL("image/jpeg", 0.8) });
      }
      URL.revokeObjectURL(v.src); res({ dur, frames });
    };
  });
}
export const dataUrlToBlob = async (u) => (await fetch(u)).blob();
export function shrinkImage(blob, maxSide = 1280) {
  return new Promise((res) => { const i = new Image(); i.onload = () => { const k = Math.min(1, maxSide / Math.max(i.width, i.height)); const c = document.createElement("canvas"); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k); c.getContext("2d").drawImage(i, 0, 0, c.width, c.height); URL.revokeObjectURL(i.src); res(c.toDataURL("image/jpeg", 0.85)); }; i.onerror = () => res(null); i.src = URL.createObjectURL(blob); });
}
function untar(u8) {
  const files = []; let o = 0;
  while (o + 512 <= u8.length) {
    const name = dec(u8.subarray(o, o + 100)).replace(/\0.*$/s, ""); if (!name) break;
    const size = parseInt(dec(u8.subarray(o + 124, o + 136)).replace(/\0.*$/s, "").trim() || "0", 8); const type = String.fromCharCode(u8[o + 156]);
    const prefix = dec(u8.subarray(o + 345, o + 500)).replace(/\0.*$/s, "");
    if (type === "0" || type === "\0") files.push({ name: (prefix ? prefix + "/" : "") + name, data: u8.slice(o + 512, o + 512 + size) });
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

// Lee cualquier cosa. Devuelve [{title, kind, text, images?:[dataURL]}]
export async function readAny(name, u8, mime = "", onStatus, depth = 0) {
  const n = name.toLowerCase(); const out = [];
  const push = (kind, text, images) => out.push({ title: name, kind, text, images });
  onStatus?.("Leyendo " + name + "…");
  if (depth > 3) return out;
  if (/\.zip$|\.cbz$/.test(n) || mime === "application/zip") {
    const files = unzipSync(u8);
    for (const [p, d] of Object.entries(files)) if (!p.endsWith("/") && !/__MACOSX|\/\./.test(p)) for (const r of await readAny(name + "/" + p, d, "", onStatus, depth + 1)) out.push(r);
  } else if (/\.(tar\.gz|tgz)$/.test(n)) {
    for (const f of untar(gunzipSync(u8))) for (const r of await readAny(name + "/" + f.name, f.data, "", onStatus, depth + 1)) out.push(r);
  } else if (/\.tar$/.test(n)) {
    for (const f of untar(u8)) for (const r of await readAny(name + "/" + f.name, f.data, "", onStatus, depth + 1)) out.push(r);
  } else if (/\.gz$/.test(n)) {
    for (const r of await readAny(name.replace(/\.gz$/i, ""), gunzipSync(u8), "", onStatus, depth + 1)) out.push(r);
  } else if (/\.pdf$/.test(n) || mime === "application/pdf") push("pdf", await pdfText(u8));
  else if (/\.docx$/.test(n)) { const m0 = await import("mammoth"); const m = m0.extractRawText ? m0 : m0.default; push("word", (await m.extractRawText({ arrayBuffer: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) })).value); }
  else if (/\.(xlsx|xlsm|xls|ods)$/.test(n)) { const X = await import("xlsx"); const wb = X.read(u8, { type: "array" }); push("hoja", wb.SheetNames.map((s) => "## " + s + "\n" + X.utils.sheet_to_csv(wb.Sheets[s])).join("\n\n")); }
  else if (/\.(pptx|odt|odp|epub)$/.test(n)) {
    const z = unzipSync(u8); const keys = Object.keys(z).filter((k) => /ppt\/slides\/slide\d+\.xml$|^content\.xml$|\.x?html?$/.test(k)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    push(n.endsWith("pptx") ? "presentación" : n.endsWith("epub") ? "libro" : "documento", keys.map((k) => /html?$/.test(k) ? htmlText(strFromU8(z[k])).text : xmlText(strFromU8(z[k]))).join("\n\n"));
  } else if (/\.html?$/.test(n) || mime.includes("html")) { const h = htmlText(dec(u8)); push("web", (h.title ? h.title + "\n\n" : "") + h.text); }
  else if (IMG_EXT.test(n) || mime.startsWith("image/")) {
    const blob = new Blob([u8], { type: mime || "image/" + (n.split(".").pop() === "jpg" ? "jpeg" : n.split(".").pop()) });
    let text = ""; try { onStatus?.("Leyendo el texto de " + name + "…"); text = await ocr(blob, onStatus); } catch (e) { console.error("OCR", e); text = ""; }
    const img = await shrinkImage(blob); if (!img) console.error("IMG null");
    push("imagen", "Imagen " + name + (text.trim() ? ". Texto que aparece en ella:\n" + text : ". No contiene texto legible."), img ? [img] : []);
  } else if (VID_EXT.test(n) || mime.startsWith("video/")) {
    onStatus?.("Mirando el vídeo " + name + "…");
    const { dur, frames } = await videoFrames(new Blob([u8], { type: mime || "video/mp4" }));
    let text = "Vídeo " + name + " (" + Math.round(dur) + " s). Fotogramas analizados: " + frames.length + ".\n";
    for (const f of frames) { let t = ""; try { t = (await ocr(await dataUrlToBlob(f.url), onStatus)).trim(); } catch (e) { console.error("OCR", e); } if (t) text += "\n[" + Math.round(f.t) + " s] Texto en pantalla: " + t; }
    let tr; try { tr = await transcribe(u8, onStatus); } catch (e) { console.error("ASR", e); tr = { text: "", err: asrErr(e) }; }
    text += tr.err ? "\n(No pude transcribir el audio: " + tr.err + ")" : audioNote(tr);
    push("vídeo", text, frames.slice(0, 4).map((f) => f.url));
  } else if (AUD_EXT.test(n) || mime.startsWith("audio/")) {
    onStatus?.("Escuchando " + name + "…");
    let tr; try { tr = await transcribe(u8, onStatus); } catch (e) { console.error("ASR", e); tr = { text: "", err: asrErr(e) }; }
    push("audio", "Audio " + name + (tr.dur ? " (" + fmtT(tr.dur) + ")" : "") + "." + (tr.err ? "\n(No pude transcribirlo: " + tr.err + ")" : audioNote(tr)));
  } else if (TEXT_EXT.test(n) || mime.startsWith("text/") || mime.includes("json")) push("texto", dec(u8));
  else {
    // ¿Parece texto?
    const head = u8.subarray(0, 4000); let bad = 0; for (const b of head) if (b === 0 || (b < 9)) bad++;
    if (bad === 0 && u8.length) push("texto", dec(u8));
  }
  return out;
}

// ---------- Descargar URLs ----------
const b64ToU8 = (b) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
export async function fetchUrl(url) {
  if (!/^https?:\/\//i.test(url)) throw new Error("URL no válida");
  if (Capacitor.isNativePlatform()) {
    const r = await CapacitorHttp.get({ url, responseType: "arraybuffer", connectTimeout: 15000, readTimeout: 60000, headers: { "User-Agent": "Mozilla/5.0 Johnny5" } });
    if (r.status >= 400) throw new Error("La web respondió " + r.status);
    const ct = Object.entries(r.headers || {}).find(([k]) => k.toLowerCase() === "content-type")?.[1] || "";
    return { u8: typeof r.data === "string" ? b64ToU8(r.data) : new Uint8Array(r.data), type: ct, url: r.url || url };
  }
  if (window.j5?.get) { const r = await window.j5.get(url); if (r.status >= 400) throw new Error("La web respondió " + r.status); return { u8: b64ToU8(r.b64), type: r.type, url: r.url || url }; }
  const r = await fetch(url); if (!r.ok) throw new Error("La web respondió " + r.status);
  return { u8: new Uint8Array(await r.arrayBuffer()), type: r.headers.get("content-type") || "", url: r.url || url };
}
export async function readUrl(url, onStatus) {
  onStatus?.("Leyendo " + url + "…");
  const { u8, type, url: final } = await fetchUrl(url);
  let name = decodeURIComponent(new URL(final).pathname.split("/").pop() || new URL(final).hostname);
  if (type.includes("html") || (!/\.[a-z0-9]{2,5}$/i.test(name) && !type)) { const h = htmlText(dec(u8)); return [{ title: h.title || final, kind: "web", text: h.text }]; }
  return readAny(name, u8, type.split(";")[0], onStatus);
}
