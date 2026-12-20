import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/loan.ts', import.meta.url), 'utf8')
const compile = (value) => ts.transpile(value, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const moneyUrl = new URL('../src/lib/money.js', import.meta.url).href
const javascript = compile(source).replace("from './money.js'", `from '${moneyUrl}'`)
const moduleUrl = `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
const { generateLoanSchedule } = await import(moduleUrl)

test('calculates a zero-interest loan and clamps payment days at month end', () => {
  const result = generateLoanSchedule({ principal: 1000, annualRatePct: 0, monthlyPayment: 300, startMonth: '2026-01', dayOfMonth: 31 })
  assert.equal(result.installmentCount, 4)
  assert.deepEqual(result.installments.map((row) => row.payment), [300, 300, 300, 100])
  assert.deepEqual(result.installments.map((row) => row.date), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
  assert.equal(result.totalInterest, 0)
  assert.equal(result.totalPaid, 1000)
  assert.equal(result.payoffDate, '2026-04-30')
})

test('splits interest and principal correctly for a positive annual rate', () => {
  const result = generateLoanSchedule({ principal: 1200, annualRatePct: 6, monthlyPayment: 110, startMonth: '2026-01' })
  assert.equal(result.installments[0].interest, 6)
  assert.equal(result.installments[0].principal, 104)
  assert.equal(result.installments[0].closingBalance, 1096)
  assert.ok(result.totalInterest > 0)
  assert.equal(result.installments.at(-1).closingBalance, 0)
})

test('extra repayments shorten the payoff period and reduce total interest', () => {
  const normal = generateLoanSchedule({ principal: 10000, annualRatePct: 5, monthlyPayment: 500, startMonth: '2026-01' })
  const extra = generateLoanSchedule({ principal: 10000, annualRatePct: 5, monthlyPayment: 500, extraPayment: 100, startMonth: '2026-01' })
  assert.ok(extra.installmentCount < normal.installmentCount)
  assert.ok(extra.totalInterest < normal.totalInterest)
  assert.equal(extra.installments[0].extraPayment, 100)
})

test('supports payment intervals longer than one month', () => {
  const result = generateLoanSchedule({ principal: 1000, annualRatePct: 12, monthlyPayment: 600, intervalMonths: 3, startMonth: '2026-01', dayOfMonth: 30 })
  assert.equal(result.installments[0].interest, 30)
  assert.equal(result.installments[0].date, '2026-01-30')
  assert.equal(result.installments[1].date, '2026-04-30')
})

test('rejects invalid loan inputs and payments that cannot amortize interest', () => {
  assert.throws(() => generateLoanSchedule({ principal: 0, annualRatePct: 5, monthlyPayment: 100, startMonth: '2026-01' }), /principal/)
  assert.throws(() => generateLoanSchedule({ principal: 1000, annualRatePct: -1, monthlyPayment: 100, startMonth: '2026-01' }), /interest rate/)
  assert.throws(() => generateLoanSchedule({ principal: 1000, annualRatePct: 12, monthlyPayment: 10, startMonth: '2026-01' }), /exceed the interest/)
  assert.throws(() => generateLoanSchedule({ principal: 1000, annualRatePct: 5, monthlyPayment: 100, extraPayment: -1, startMonth: '2026-01' }), /cannot be negative/)
  assert.throws(() => generateLoanSchedule({ principal: 1000, annualRatePct: 5, monthlyPayment: 100, startMonth: '2026-13' }), /YYYY-MM/)
})


test('includes optional upfront fees in total borrowing cost without changing amortization', () => {
  const withoutFee = generateLoanSchedule({ principal: 1000, annualRatePct: 0, monthlyPayment: 300, startMonth: '2026-01' })
  const withFee = generateLoanSchedule({ principal: 1000, annualRatePct: 0, monthlyPayment: 300, upfrontFee: 45.5, startMonth: '2026-01' })
  assert.equal(withFee.totalFees, 45.5)
  assert.equal(withFee.totalPaid, withoutFee.totalPaid)
  assert.equal(withFee.totalCost, 1045.5)
  assert.equal(withFee.totalInterest, withoutFee.totalInterest)
  assert.throws(() => generateLoanSchedule({ principal: 1000, annualRatePct: 0, monthlyPayment: 300, upfrontFee: -1, startMonth: '2026-01' }), /fee cannot be negative/)
})
