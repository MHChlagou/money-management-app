import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const chrome = process.env.CHROME_BIN
if (!chrome) throw new Error('CHROME_BIN must point to a Chromium executable')

const base = '/money-management-app/'
const url = `http://127.0.0.1:4174${base}`
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4174', '--strictPort'], {
  stdio: 'ignore',
  env: process.env,
})
let browser
let socket
const stop = () => {
  socket?.close()
  browser?.kill('SIGTERM')
  server.kill('SIGTERM')
}

try {
  let ready = false
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) throw new Error('Vite preview server exited before becoming ready')
    try {
      const response = await fetch(url)
      if (response.ok) { ready = true; break }
    } catch {}
    await delay(200)
  }
  if (!ready) throw new Error(`Pages preview did not serve ${url}`)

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
      const response = await fetch('http://127.0.0.1:9223/json/list')
      const targets = await response.json()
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
    const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text || 'Browser evaluation failed')
    return response.result?.value
  }
  const waitFor = async (predicate, description, attempts = 150) => {
    let value
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      value = await evaluate(predicate)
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

  const online = await waitFor(
    'document.querySelector("#root")?.childElementCount > 0',
    'the Reserve app to render while online',
  ).catch(async (error) => {
    const diagnostic = await evaluate('({ url: location.href, readyState: document.readyState, title: document.title, root: document.querySelector("#root")?.innerHTML?.slice(0, 1200), body: document.body.innerText?.slice(0, 600), resources: performance.getEntriesByType("resource").map((entry) => entry.name).slice(-20) })')
    throw new Error(`${error.message}: ${JSON.stringify({ diagnostic, browserErrors })}`)
  })
  if (!online) throw new Error('Reserve did not render online')

  await waitFor(
    '(async () => { const registrations = await navigator.serviceWorker.getRegistrations(); return registrations.some((registration) => registration.active?.state === "activated") })()',
    'the PWA service worker to activate',
  )

  // The first navigation installs the worker; reload once so this page is controlled by it.
  await send('Page.reload')
  await waitFor(
    'Boolean(navigator.serviceWorker.controller) && document.querySelector("#root")?.innerText?.trim().length > 0',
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
  const offlineResult = await waitFor(
    '(() => { const text = document.querySelector("#root")?.childElementCount ? "rendered" : ""; return !navigator.onLine && Boolean(navigator.serviceWorker.controller) && text.length > 0 ? text : false })()',
    'Reserve to render after an offline reload',
  )
  if (!offlineResult) throw new Error('Offline reload did not render the app shell')
  process.stdout.write('PASS: GitHub Pages PWA installs its service worker and reloads the app shell while offline\n')
} finally {
  stop()
}
