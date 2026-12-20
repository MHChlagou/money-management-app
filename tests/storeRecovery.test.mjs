import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

// Runs the real store against fake browser storage. Each load gets a fresh module, like a page reload.
const lib = new URL('../src/lib/', import.meta.url)
const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
const compile = async (name, imports = {}) => {
  let code = ts.transpile(await readFile(new URL(name, lib), 'utf8'), { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
  for (const [from, to] of Object.entries(imports)) code = code.replaceAll(`from '${from}'`, `from '${to}'`)
  return code
}
const money = new URL('money.js', lib).href
const types = dataUrl(await compile('types.ts'))
const migrations = dataUrl(await compile('migrations.ts', { './types': types, './money.js': money }))
const storeSource = await compile('store.ts', {
  react: dataUrl('export const useSyncExternalStore = (_subscribe, get) => get()'),
  './types': types, './migrations': migrations,
  './backup': dataUrl(await compile('backup.ts', { './money.js': money })),
  './storageBootstrap': dataUrl(await compile('storageBootstrap.ts')),
  './storageCapabilities': dataUrl(await compile('storageCapabilities.ts')),
  './indexedDb.js': dataUrl(`
    export const readIndexedDbSnapshot = async () => {
      await globalThis.fakeDb.opened
      return globalThis.fakeDb.snapshot && { state: globalThis.fakeDb.snapshot }
    }
    export const mirrorStateToIndexedDB = async (state) => { globalThis.fakeDb.snapshot = state; return true }`),
})
const { migrate } = await import(migrations)
/** Lets the fake database answer, then runs everything that was waiting on it. */
const settle = () => { globalThis.fakeDb.open(); return new Promise((resolve) => setImmediate(resolve)) }
const KEY = 'monthly-money:v1'
let loads = 0
const load = async ({ stored = null, snapshot = null }) => {
  const saved = new Map(stored === null ? [] : [[KEY, stored]])
  const events = {}
  globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }
  globalThis.window = { addEventListener: (name, listener) => { events[name] = listener } }
  let open
  const opened = new Promise((resolve) => { open = resolve })
  globalThis.fakeDb = { snapshot, opened, open }
  const store = await import(dataUrl(`${storeSource}\n// load ${loads++}`))
  return { store, saved, events }
}
const data = migrate({ version: 4, defaultSalary: 3000, onboarded: true })

test('lost localStorage enters recovery and keeps the IndexedDB copy', async () => {
  const { store, saved } = await load({ snapshot: data })
  store.setState((s) => ({ ...s, onboarded: true }))
  await settle()
  assert.equal(store.getStorageStatus(), 'recovery')
  store.setState((s) => ({ ...s, theme: 'light' }))
  await settle()
  assert.equal(globalThis.fakeDb.snapshot, data)
  assert.equal(saved.size, 0)

  store.replaceState(data)
  await settle()
  assert.equal(store.getStorageStatus(), 'saved')
  assert.equal(JSON.parse(saved.get(KEY)).defaultSalary, 3000)
})

test('a first launch saves normally, including changes made while the copy is checked', async () => {
  const { store, saved } = await load({})
  assert.equal(store.getStorageStatus(), 'checking')
  store.setState((s) => ({ ...s, defaultSalary: 1200 }))
  await settle()
  assert.equal(store.getStorageStatus(), 'saved')
  assert.equal(JSON.parse(saved.get(KEY)).defaultSalary, 1200)
  assert.equal(globalThis.fakeDb.snapshot.defaultSalary, 1200)
})

test('an empty copy does not block a fresh start', async () => {
  const { store } = await load({ snapshot: migrate({ version: 4 }) })
  await settle()
  assert.equal(store.getStorageStatus(), 'saved')
})

test('a valid save from another tab ends recovery; an invalid one is ignored', async () => {
  const { store, saved, events } = await load({ stored: '{broken', snapshot: data })
  assert.equal(store.getStorageStatus(), 'recovery')
  const log = console.error
  console.error = () => {}
  events.storage({ key: KEY, newValue: '{"months":{"2026-99":{}}}' })
  console.error = log
  assert.equal(store.getStorageStatus(), 'recovery')
  events.storage({ key: KEY, newValue: JSON.stringify(data) })
  assert.equal(store.getStorageStatus(), 'saved')
  store.setState((s) => ({ ...s, defaultSalary: 3100 }))
  assert.equal(JSON.parse(saved.get(KEY)).defaultSalary, 3100)
})
