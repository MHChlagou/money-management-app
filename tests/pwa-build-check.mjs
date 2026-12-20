import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'

const dist = path.resolve('dist')
const base = '/money-management-app/'

const html = await readFile(path.join(dist, 'index.html'), 'utf8')
const manifest = JSON.parse(await readFile(path.join(dist, 'manifest.webmanifest'), 'utf8'))
const serviceWorker = await readFile(path.join(dist, 'sw.js'), 'utf8')
const rootFiles = await readdir(dist)
const assetFiles = await readdir(path.join(dist, 'assets'))

test('GitHub Pages HTML uses the repository base path for every local asset', () => {
  const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1])
  const localUrls = urls.filter((url) => url.startsWith('/') && !url.startsWith('//'))
  assert.ok(localUrls.length > 0, 'expected local HTML assets')
  for (const url of localUrls) {
    assert.ok(url.startsWith(base), `local asset escapes GitHub Pages base path: ${url}`)
  }
  assert.match(html, /<div id="root"><\/div>/)
})

test('PWA manifest is scoped to the GitHub Pages deployment path', async () => {
  assert.equal(manifest.start_url, base)
  assert.equal(manifest.scope, base)
  assert.equal(manifest.display, 'standalone')
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2)
  for (const icon of manifest.icons) {
    const file = path.resolve(dist, icon.src)
    assert.ok(file.startsWith(`${dist}${path.sep}`), `icon escapes build directory: ${icon.src}`)
    assert.ok((await stat(file)).isFile(), `manifest icon is missing: ${icon.src}`)
  }
})

test('service worker includes the app shell and generated JavaScript/CSS bundles', () => {
  assert.ok(rootFiles.includes('sw.js'), 'service worker was not generated')
  assert.ok(rootFiles.some((file) => file.startsWith('workbox-')), 'Workbox runtime was not generated')
  assert.ok(serviceWorker.includes('index.html'), 'app shell is not referenced by the service worker')
  const bundles = assetFiles.filter((file) => /\.(?:js|css)$/.test(file))
  assert.ok(bundles.some((file) => serviceWorker.includes(file)), 'generated application bundles are not precached')
})
