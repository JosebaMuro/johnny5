const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("j5", { post: (url, headers, body) => ipcRenderer.invoke("j5-post", url, headers, body), get: (url) => ipcRenderer.invoke("j5-get", url) });
