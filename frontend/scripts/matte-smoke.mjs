// Smoke test for the RVM matte integration (lib/rvmMatte.js). Verifies the fragile
// onnxruntime-web + self-hosted-model plumbing end-to-end in a real browser: the model loads on
// the WASM EP, the I/O names match, an inference runs with our tensor shapes, and the recurrent
// states feed back across frames. Run:  node scripts/matte-smoke.mjs   (needs the model present:
// `npm run setup:models`). Headless; auto-detects a Chrome/Chromium binary.
//
// This is the regression guard for the class of bug that shipped before — a reveal that "worked"
// in an ad-hoc test but broke in the real build/browser, with no runnable check to catch it.
import http from 'node:http'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve, extname, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const FRONTEND = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = (await import('node:module')).createRequire(FRONTEND + '/package.json')
const puppeteer = require('puppeteer-core')

function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]
  // puppeteer's downloaded Chrome-for-Testing cache
  const cache = resolve(process.env.HOME || '', '.cache/puppeteer/chrome')
  if (existsSync(cache)) {
    for (const d of readdirSync(cache)) {
      for (const p of [
        `${cache}/${d}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
        `${cache}/${d}/chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
        `${cache}/${d}/chrome-linux64/chrome`,
      ]) if (existsSync(p)) candidates.unshift(p)
    }
  }
  return candidates.find((p) => existsSync(p))
}

const MODEL = resolve(FRONTEND, 'public/models/rvm_mobilenetv3_fp32.onnx')
if (!existsSync(MODEL)) {
  console.error('✗ model missing: public/models/rvm_mobilenetv3_fp32.onnx — run `npm run setup:models` first.')
  process.exit(1)
}
const chrome = findChrome()
if (!chrome) { console.error('✗ no Chrome/Chromium found. Set CHROME_PATH.'); process.exit(1) }

const TYPES = { '.html': 'text/html', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream' }
const fileFor = (p) => {
  if (p === '/' || p === '/matte-smoke.html') return resolve(FRONTEND, 'scripts/matte-smoke.html')
  if (p.startsWith('/models/')) return resolve(FRONTEND, 'public' + p)
  if (p.startsWith('/ort-dist/')) return resolve(FRONTEND, 'node_modules/onnxruntime-web/dist', p.slice('/ort-dist/'.length))
  return null
}
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]); const f = fileFor(p)
  if (!f || !existsSync(f)) { res.writeHead(404); res.end('nf'); return }
  res.writeHead(200, { 'content-type': TYPES[extname(f)] || 'application/octet-stream',
    'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' })
  res.end(readFileSync(f))
})
const PORT = 8795
await new Promise((r) => server.listen(PORT, '127.0.0.1', r))

const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-first-run', '--no-default-browser-check'] })
let result
try {
  const page = await browser.newPage()
  await page.goto(`http://127.0.0.1:${PORT}/matte-smoke.html`, { waitUntil: 'load' })
  await page.waitForFunction('window.__smoke_ready === true', { timeout: 20000 })
  await page.evaluate(() => window.__smoke_run())
  await page.waitForFunction('window.__smoke !== undefined', { timeout: 60000 })
  result = await page.evaluate(() => window.__smoke)
} finally {
  await browser.close(); server.close()
}

console.log(JSON.stringify(result, null, 2))
if (result && result.ok) { console.log('✓ matte smoke passed'); process.exit(0) }
console.error('✗ matte smoke FAILED'); process.exit(1)
