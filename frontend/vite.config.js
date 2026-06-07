import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { mkdirSync, writeFileSync, readdirSync, statSync, unlinkSync } from 'node:fs'

const __dirname = dirname(fileURLToPath(import.meta.url))

// DEV-ONLY: receive auto-recorded reveal clips from BackgroundBlurOverlay and write them to
// frontend/.captures/ so the effect can be reviewed/debugged hands-free (no button, no prompt).
// `apply: 'serve'` keeps it out of production builds. Keeps only the most recent KEEP clips.
function revealCapturePlugin() {
  const KEEP = 12
  return {
    name: 'reveal-capture',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== '/__reveal-capture' || req.method !== 'POST') return next()
        const chunks = []
        req.on('data', (c) => chunks.push(c))
        req.on('end', () => {
          try {
            const dir = resolve(__dirname, '.captures')
            mkdirSync(dir, { recursive: true })
            writeFileSync(resolve(dir, `reveal-${Date.now()}.webm`), Buffer.concat(chunks))
            const files = readdirSync(dir)
              .filter((f) => f.endsWith('.webm'))
              .map((f) => ({ f, t: statSync(resolve(dir, f)).mtimeMs }))
              .sort((a, b) => b.t - a.t)
            files.slice(KEEP).forEach((x) => unlinkSync(resolve(dir, x.f)))
            res.statusCode = 204
            res.end()
          } catch (e) {
            res.statusCode = 500
            res.end(String(e))
          }
        })
      })
    },
  }
}

// shared/ lives a level up from src/ but inside the project root, so it is importable.
export default defineConfig({
  plugins: [react(), revealCapturePlugin()],
  // host:true binds on the LAN; allowedHosts:true accepts the cloudflared tunnel
  // hostname (otherwise Vite returns "host not allowed" for the public URL).
  server: { port: 5173, host: true, allowedHosts: true },
  // Pre-bundle the PDF libs so the first (lazy) Download click is instant.
  // Exclude onnxruntime-web: esbuild pre-bundling mangles its dynamic wasm-glue imports,
  // breaking the self-hosted wasm load (ort-wasm-*.mjs). The RVM matte engine sets
  // ort.env.wasm.wasmPaths='/ort/' and loads the runtime from public/ort instead.
  optimizeDeps: { include: ['html2canvas', 'jspdf'], exclude: ['onnxruntime-web'] },
})
