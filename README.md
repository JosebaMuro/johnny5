# Johnny 5

Chat con un robot curioso inspirado en Johnny 5. Aplicación independiente para Windows, Linux y Android.

## Descargas

Los paquetes listos para instalar están en [Releases](../../releases):

- **Android**: `Johnny5-<versión>-android.apk` (firmado con clave de depuración; activa "instalar apps de origen desconocido").
- **Windows**: `Johnny5-<versión>-win-x64.zip` (portable: descomprime y abre `Johnny 5.exe`).
- **Linux**: `Johnny5-<versión>-x86_64.AppImage` (`chmod +x` y ejecútalo).

## Cerebros disponibles

- **FreeLLMAPI** (predeterminado): API compatible con OpenAI en `http://localhost:3001`, modelo `auto`.
- **Modelo GGUF en el dispositivo** con wllama (WebGPU o CPU).
- **Servidor local**: llama.cpp, Ollama, LM Studio; NPU mediante Lemonade, OpenVINO o Foundry Local.
- **Anthropic**, con tu propia clave.

Desde la 1.1 tiene memoria persistente (recuerdos y documentos con búsqueda BM25) y puede leer ZIP, PDF, DOCX, XLSX, PPTX, ODT, EPUB, HTML, imágenes con OCR (español e inglés) y fotogramas de vídeo.

Desde la 1.2 transcribe el audio de vídeos y de archivos de audio y música (mp3, wav, ogg, opus, m4a, aac, flac) con Whisper en el dispositivo (WebGPU o CPU), con detección de idioma y marcas de tiempo. El modelo (Tiny, Base o Small) se elige en Ajustes, en "Oído", y se descarga de Hugging Face la primera vez.

## Compilar

```bash
npm install
npm run bundle          # genera www/js (no está en el repo; hay que generarlo)
npm run dist:linux      # AppImage en dist/
npm run dist:win        # zip de Windows en dist/
npx cap sync android    # copia www/ al proyecto Android
cd android && ./gradlew assembleDebug
```

Android necesita el SDK (platform 36, build-tools 36) y `android/local.properties` con `sdk.dir`.

## Estructura

- `src/`: código de la app (`app.js`, `learn.js` para leer documentos).
- `www/`: la web que empaquetan Electron y Capacitor (incluye wasm de wllama, datos OCR y fuentes).
- `electron/`: proceso principal de escritorio.
- `android/`: proyecto Capacitor para Android.
