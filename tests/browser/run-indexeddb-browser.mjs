import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const chrome = process.env.CHROME_BIN
if (!chrome) throw new Error('CHROME_BIN must point to a Chromium executable')

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], {
  stdio: 'ignore',
  env: process.env,
})
const stopServer = () => server.kill('SIGTERM')

try {
  let ready = false
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (server.exitCode !== null) throw new Error('Vite preview server exited before becoming ready')
    try {
      const response = await fetch('http://127.0.0.1:4173/tests/browser/indexeddb.html')
      if (response.ok) { ready = true; break }
    } catch {}
    await delay(200)
  }
  if (!ready) throw new Error('Vite server did not become ready')

  const result = await new Promise((resolve, reject) => {
    const browser = spawn(chrome, [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--virtual-time-budget=10000',
      '--no-first-run',
      '--no-default-browser-check',
      '--user-data-dir=/tmp/reserve-indexeddb-browser-test',
      '--dump-dom',
      'http://127.0.0.1:4173/tests/browser/indexeddb.html',
    ], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    browser.stdout.on('data', (chunk) => { stdout += chunk })
    browser.stderr.on('data', (chunk) => { stderr += chunk })
    const timeout = setTimeout(() => browser.kill('SIGKILL'), 20000)
    browser.on('error', reject)
    browser.on('close', (code) => {
      clearTimeout(timeout)
      if (code !== 0) return reject(new Error(`Chromium exited ${code}: ${stderr}`))
      const status = /id="result"[^>]*data-status="([^"]+)"/.exec(stdout)?.[1]
      const message = /<output[^>]*>([\s\S]*?)<\/output>/.exec(stdout)?.[1]?.replace(/<[^>]+>/g, '')
      if (status !== 'passed') return reject(new Error(message || `Browser test status: ${status || 'missing'}; ${stderr}`))
      resolve(message)
    })
  })
  process.stdout.write(`${result}\n`)
} finally {
  stopServer()
}
