import test from 'node:test'
import assert from 'node:assert/strict'
import { addMoney, subtractMoney, sumMoney, toMinorUnits, fromMinorUnits, roundMoney } from '../src/lib/money.js'

test('converts major and minor units for two-decimal currencies', () => {
  assert.equal(toMinorUnits(12.34, 'EUR'), 1234)
  assert.equal(fromMinorUnits(1234, 'EUR'), 12.34)
})

test('avoids floating point accumulation drift', () => {
  assert.equal(addMoney(0.1, 0.2, 'EUR'), 0.3)
  assert.equal(sumMoney([0.1, 0.2, 0.3, 0.4], 'EUR'), 1)
})

test('subtracts and rounds at the currency precision', () => {
  assert.equal(subtractMoney(10, 0.1, 'EUR'), 9.9)
  assert.equal(roundMoney(1.005, 'EUR'), 1.01)
})

test('supports three-decimal currencies and symmetric negative rounding', () => {
  assert.equal(toMinorUnits(12.345, 'KWD'), 12345)
  assert.equal(fromMinorUnits(12345, 'KWD'), 12.345)
  assert.equal(roundMoney(-1.005, 'EUR'), -1.01)
})

test('supports zero-decimal currencies', () => {
  assert.equal(toMinorUnits(1250, 'JPY'), 1250)
  assert.equal(addMoney(100, 25, 'JPY'), 125)
})

test('rejects invalid values and unsafe totals', () => {
  assert.throws(() => toMinorUnits(Number.NaN), /finite/)
  assert.throws(() => toMinorUnits(Number.MAX_VALUE), /safe integer/)
  assert.throws(() => fromMinorUnits(1.5), /safe integer/)
  assert.throws(() => sumMoney([Number.MAX_SAFE_INTEGER, 1]), /safe integer/)
})

test('builds one currency formatter per currency, not one per amount', () => {
  const Original = Intl.NumberFormat
  let built = 0
  Intl.NumberFormat = class extends Original { constructor(...args) { super(...args); built += 1 } }
  try { sumMoney(Array.from({ length: 500 }, () => 1.1), 'SEK') } finally { Intl.NumberFormat = Original }
  assert.equal(built, 1)
})
