const { app, BrowserWindow, shell, ipcMain, protocol, net } = require("electron");
const { pathToFileURL } = require("url");
const path = require("path");
app.commandLine.appendSwitch("enable-unsafe-webgpu");
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const WWW = path.join(__dirname, "..", "www");
if (process.platform === "linux") app.commandLine.appendSwitch("enable-features", "Vulkan");

// Peticiones a servidores locales (FreeLLMAPI, llama.cpp, Ollama…) sin límites CORS
ipcMain.handle("j5-post", async (_e, url, headers, body) => {
  if (!/^https?:\/\//.test(url)) throw new Error("URL no válida");
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 180000);
  try { const r = await fetch(url, { method: "POST", headers, body, signal: ctl.signal }); return { status: r.status, text: await r.text() }; }
  finally { clearTimeout(t); }
});

// Descarga de URLs para que Johnny 5 aprenda (máx. 100 MB)
ipcMain.handle("j5-get", async (_e, url) => {
  if (!/^https?:\/\//.test(url)) throw new Error("URL no válida");
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await net.fetch(url, { signal: ctl.signal, headers: { "User-Agent": "Mozilla/5.0 (Johnny5)" } });
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 100 * 1048576) throw new Error("Archivo demasiado grande");
    return { status: r.status, type: r.headers.get("content-type") || "", url: r.url, b64: buf.toString("base64") };
  } finally { clearTimeout(t); }
});

function create() {
  const win = new BrowserWindow({
    width: 1100, height: 760, minWidth: 380, minHeight: 520,
    title: "Johnny 5", backgroundColor: "#10201f", autoHideMenuBar: true,
    icon: path.join(__dirname, "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadURL("app://local/index.html");
}
app.whenReady().then(() => {
  // Sirve la app con aislamiento entre orígenes: permite varios hilos de CPU para los modelos GGUF
  protocol.handle("app", async (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, "");
    const file = path.join(WWW, rel || "index.html");
    if (!file.startsWith(WWW)) return new Response("no", { status: 403 });
    const r = await net.fetch(pathToFileURL(file).toString());
    const h = new Headers(r.headers);
    h.set("Cross-Origin-Opener-Policy", "same-origin");
    h.set("Cross-Origin-Embedder-Policy", "require-corp");
    if (file.endsWith(".wasm")) h.set("Content-Type", "application/wasm");
    return new Response(r.body, { status: r.status, headers: h });
  });
  create();
});
app.on("window-all-closed", () => app.quit());
