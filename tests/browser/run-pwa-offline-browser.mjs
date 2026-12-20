import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const chrome = process.env.CHROME_BIN
if (!chrome) throw new Error('CHROME_BIN must point to a Chromium executable')

const base = '/money-management-app/'
const url = `http://127.0.0.1:4174${base}`
const dist = path.resolve('dist')
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url || '/', url).pathname)
    if (!pathname.startsWith(base)) {
      response.writeHead(404).end('Not found')
      return
    }
    let relative = pathname.slice(base.length)
    if (!relative || relative.endsWith('/')) relative += 'index.html'
    let target = path.resolve(dist, relative)
    if (!target.startsWith(`${dist}${path.sep}`) && target !== dist) {
      response.writeHead(403).end('Forbidden')
      return
    }
    let content
    try {
      content = await readFile(target)
    } catch {
      // GitHub Pages-style SPA fallback applies only to extensionless navigation paths.
      if (path.extname(relative)) {
        response.writeHead(404).end('Not found')
        return
      }
      target = path.join(dist, 'index.html')
      content = await readFile(target)
    }
    response.writeHead(200, {
      'Content-Type': mimeTypes[path.extname(target)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Service-Worker-Allowed': base,
    })
    response.end(content)
  } catch {
    response.writeHead(400).end('Bad request')
  }
})
let browser
let socket
const stop = () => {
  socket?.close()
  browser?.kill('SIGTERM')
  server.close()
}

try {
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(4174, '127.0.0.1', resolve)
  })
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Pages-like static host did not serve ${url}`)

  browser = spawn(chrome, [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=9223',
    '--user-data-dir=/tmp/reserve-pwa-offline-browser-test',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })

  let browserError = ''
  browser.stderr.on('data', (chunk) => { browserError += chunk })

  let target
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (browser.exitCode !== null) throw new Error(`Chromium exited early: ${browserError}`)
    try {
      const targetsResponse = await fetch('http://127.0.0.1:9223/json/list')
      const targets = await targetsResponse.json()
      target = targets.find((item) => item.type === 'page')
      if (target?.webSocketDebuggerUrl) break
    } catch {}
    await delay(100)
  }
  if (!target?.webSocketDebuggerUrl) throw new Error(`Chromium DevTools target did not become ready: ${browserError}`)

  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })

  let nextId = 0
  const pending = new Map()
  const browserErrors = []
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (message.method === 'Runtime.exceptionThrown' || message.method === 'Log.entryAdded' || message.method === 'Network.loadingFailed') {
      browserErrors.push(message)
    }
    if (message.method === 'Network.responseReceived' && message.params?.response?.status >= 400) {
      browserErrors.push({ method: message.method, url: message.params.response.url, status: message.params.response.status })
    }
    if (!message.id || !pending.has(message.id)) return
    const { resolve, reject } = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) reject(new Error(message.error.message))
    else resolve(message.result)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'Browser evaluation failed')
    return result.result?.value
  }
  const waitFor = async (predicate, description, attempts = 150) => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const value = await evaluate(predicate)
      if (value) return value
      await delay(200)
    }
    throw new Error(`Timed out waiting for ${description}`)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Network.enable')
  await send('Page.navigate', { url })

  await waitFor(
    'document.querySelector("#root")?.childElementCount > 0',
    'the Reserve app to render while online',
  ).catch(async (error) => {
    const diagnostic = await evaluate('({ url: location.href, readyState: document.readyState, title: document.title, root: document.querySelector("#root")?.innerHTML?.slice(0, 1200), resources: performance.getEntriesByType("resource").map((entry) => entry.name).slice(-20) })')
    throw new Error(`${error.message}: ${JSON.stringify({ diagnostic, browserErrors })}`)
  })

  await waitFor(
    '(async () => { const registrations = await navigator.serviceWorker.getRegistrations(); return registrations.some((registration) => registration.active?.state === "activated") })()',
    'the PWA service worker to activate',
  )

  // The first navigation installs the worker; reload once so this page is controlled by it.
  await send('Page.reload')
  await waitFor(
    'Boolean(navigator.serviceWorker.controller) && document.querySelector("#root")?.childElementCount > 0',
    'the app shell to be controlled by the service worker',
  )

  const cacheState = await evaluate('(async () => ({ caches: await caches.keys(), controlled: Boolean(navigator.serviceWorker.controller) }))()')
  if (!cacheState.caches.length || !cacheState.controlled) {
    throw new Error('The service worker did not create a precache or control the app page')
  }

  await send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
    connectionType: 'none',
  })
  await send('Page.reload')
  await waitFor(
    '(() => !navigator.onLine && Boolean(navigator.serviceWorker.controller) && document.querySelector("#root")?.childElementCount > 0)()',
    'Reserve to render after an offline reload',
  )
  process.stdout.write('PASS: GitHub Pages PWA installs its service worker and reloads the app shell while offline\n')
} finally {
  stop()
}
