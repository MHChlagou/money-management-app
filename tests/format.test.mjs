import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const dataUrl = (source) => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
const source = await readFile(new URL('../src/lib/format.ts', import.meta.url), 'utf8')
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
  .replace("from './i18n'", `from '${dataUrl('export const getLocale = () => "fr-FR"')}'`)
  .replace("from './store'", `from '${dataUrl('export const getState = () => ({ currency: globalThis.appCurrency })')}'`)
  .replace("from './money.js'", `from '${new URL('../src/lib/money.js', import.meta.url).href}'`)
const { formatMoney, formatMoneyFit, parseAmount } = await import(dataUrl(javascript))
const typed = (currency, raw) => { globalThis.appCurrency = currency; return parseAmount(raw) }

test('reads typed amounts in two-decimal currencies', () => {
  for (const [raw, expected] of [['1234.50', 1234.5], ['1 234,50', 1234.5], ['1,234.56', 1234.56], ['1.234,56', 1234.56], ['3,000', 3000], ['1,234,567', 1234567], ['-12,5', -12.5], ['12', 12], ['', 0], ['abc', 0], ['-', 0], ['99999999999999', 0]]) {
    assert.equal(typed('EUR', raw), expected, raw)
  }
})

test('reads three decimals as millimes when the app currency is TND', () => {
  for (const [raw, expected] of [['12,500', 12.5], ['12.500', 12.5], ['1 234,500', 1234.5], ['1.234,500', 1234.5], ['0,750', 0.75], ['1,234,567', 1234567], ['3000', 3000]]) {
    assert.equal(typed('TND', raw), expected, raw)
  }
  assert.equal(parseAmount('3,000', 'EUR'), 3000)
})

test('shows the decimals each currency uses', () => {
  const plain = (text) => text.replace(/\s/g, ' ')
  assert.equal(plain(formatMoney(12.345, 'TND')), '12,345 TND')
  assert.equal(plain(formatMoney(12.5, 'TND')), '12,500 TND')
  assert.equal(plain(formatMoney(12.5, 'EUR')), '12,50 €')
  assert.match(plain(formatMoney(1250, 'JPY')), /^1 250 /)
  assert.equal(plain(formatMoney(12.5, 'TND', { compact: true })), '13 TND')
  assert.equal(plain(formatMoneyFit(1234567.891, 'TND')), '1 234 568 TND')
  assert.equal(formatMoney(12.5, 'not a currency'), '12.50 not a currency')
})
