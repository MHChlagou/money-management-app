import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const chrome = process.env.CHROME_BIN
if (!chrome) throw new Error('CHROME_BIN must point to a Chromium executable')

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '4176', '--strictPort'], {
  stdio: 'ignore',
  env: process.env,
})
let browser
const sockets = []
const stop = () => {
  for (const socket of sockets) socket.close()
  browser?.kill('SIGTERM')
  server.kill('SIGTERM')
}

const connect = async (url) => {
  const socket = new WebSocket(url)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  sockets.push(socket)
  let nextId = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) return
    const { resolve, reject } = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) reject(new Error(message.error.message))
    else resolve(message.result)
  })
  return {
    send: (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    }),
    evaluate: async (expression) => {
      const response = await new Promise((resolve, reject) => {
        const id = ++nextId
        pending.set(id, { resolve, reject })
        socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
      })
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.text || 'Browser evaluation failed')
      return response.result?.value
    },
  }
}

const waitFor = async (evaluate, predicate, description, attempts = 150) => {
  let value
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    value = await evaluate('({ status: document.querySelector("#result")?.dataset.status, message: document.querySelector("#result")?.textContent })')
    if (predicate(value)) return value
    await delay(100)
  }
  throw new Error(`Timed out waiting for ${description}: ${JSON.stringify(value)}`)
}

try {
  const readerUrl = 'http://127.0.0.1:4176/tests/browser/storage-reader.html'
  const writerUrl = 'http://127.0.0.1:4176/tests/browser/storage-writer.html'
  let ready = false
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) throw new Error('Vite server exited before becoming ready')
    try {
      const response = await fetch(readerUrl)
      if (response.ok) { ready = true; break }
    } catch {}
    await delay(200)
  }
  if (!ready) throw new Error('Vite server did not become ready')

  browser = spawn(chrome, [
    '--headless',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=9225',
    '--user-data-dir=/tmp/reserve-storage-cross-tab-test',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  let browserError = ''
  browser.stderr.on('data', (chunk) => { browserError += chunk })

  let browserSocketUrl
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (browser.exitCode !== null) throw new Error(`Chromium exited early: ${browserError}`)
    try {
      const response = await fetch('http://127.0.0.1:9225/json/version')
      const version = await response.json()
      browserSocketUrl = version.webSocketDebuggerUrl
      if (browserSocketUrl) break
    } catch {}
    await delay(100)
  }
  if (!browserSocketUrl) throw new Error(`Chromium browser DevTools endpoint did not become ready: ${browserError}`)

  const browserCdp = await connect(browserSocketUrl)
  await browserCdp.send('Target.createTarget', { url: readerUrl })
  await browserCdp.send('Target.createTarget', { url: writerUrl })

  let targets
  let readerTarget
  let writerTarget
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await fetch('http://127.0.0.1:9225/json/list')
    targets = await response.json()
    readerTarget = targets.find((target) => target.type === 'page' && target.url === readerUrl)
    writerTarget = targets.find((target) => target.type === 'page' && target.url === writerUrl)
    if (readerTarget?.webSocketDebuggerUrl && writerTarget?.webSocketDebuggerUrl) break
    await delay(100)
  }
  if (!readerTarget?.webSocketDebuggerUrl || !writerTarget?.webSocketDebuggerUrl) {
    throw new Error('Could not open both same-origin browser tabs')
  }

  const reader = await connect(readerTarget.webSocketDebuggerUrl)
  const writer = await connect(writerTarget.webSocketDebuggerUrl)
  await reader.send('Runtime.enable')
  await writer.send('Runtime.enable')

  await waitFor(reader.evaluate, (result) => result?.status === 'ready', 'the application store to load in the reader tab')
  const writerState = {
    version: 4,
    currency: 'USD',
    recurring: [],
    months: {},
    categories: [],
    pots: [],
    accounts: [],
    ledger: [],
    onboarded: true,
  }
  await writer.evaluate(`localStorage.setItem('monthly-money:v1', ${JSON.stringify(JSON.stringify(writerState))}); true`)

  const result = await waitFor(reader.evaluate, (value) => value?.status === 'passed', 'the active store to receive the cross-tab update')
  if (result.status !== 'passed') throw new Error(result.message || 'Cross-tab storage synchronization failed')
  process.stdout.write(`${result.message}\n`)
} finally {
  stop()
}
