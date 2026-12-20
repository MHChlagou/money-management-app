import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const chrome = process.env.CHROME_BIN
if (!chrome) throw new Error('CHROME_BIN must point to a Chromium executable')

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '4175', '--strictPort'], {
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
  const url = 'http://127.0.0.1:4175/tests/browser/storage-quota.html'
  let ready = false
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) throw new Error('Vite server exited before becoming ready')
    try {
      const response = await fetch(url)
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
    '--remote-debugging-port=9224',
    '--user-data-dir=/tmp/reserve-storage-quota-browser-test',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })

  let browserError = ''
  browser.stderr.on('data', (chunk) => { browserError += chunk })
  let target
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (browser.exitCode !== null) throw new Error(`Chromium exited early: ${browserError}`)
    try {
      const response = await fetch('http://127.0.0.1:9224/json/list')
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
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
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

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Storage.enable')
  await send('Storage.overrideQuotaForOrigin', { origin: 'http://127.0.0.1:4175', quotaSize: 1024 })
  await send('Page.navigate', { url })

  let result
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const evaluation = await send('Runtime.evaluate', {
      expression: '({ status: document.querySelector("#result")?.dataset.status, message: document.querySelector("#result")?.textContent })',
      returnByValue: true,
    })
    result = evaluation.result?.value
    if (result?.status === 'passed') break
    if (result?.status === 'failed') throw new Error(result.message || 'Native storage quota check failed')
    await delay(100)
  }
  if (result?.status !== 'passed') {
    throw new Error(`Native storage quota check timed out: ${result?.message || 'no result'}`)
  }
  process.stdout.write(`${result.message}\n`)
} finally {
  stop()
}
