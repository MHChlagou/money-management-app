import { addMoney, roundMoney, subtractMoney, sumMoney } from './money.js'

export interface LoanScheduleInput {
  principal: number
  annualRatePct: number
  monthlyPayment: number
  extraPayment?: number
  upfrontFee?: number
  startMonth: string
  dayOfMonth?: number
  intervalMonths?: number
  currency?: string
}

export interface LoanInstallment {
  number: number
  date: string
  openingBalance: number
  payment: number
  interest: number
  principal: number
  extraPayment: number
  closingBalance: number
}

const validMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
const shiftMonth = (key: string, delta: number) => {
  const [year, month] = key.split('-').map(Number)
  const date = new Date(year, month - 1 + delta, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}
const monthDays = (key: string) => {
  const [year, month] = key.split('-').map(Number)
  return new Date(year, month, 0).getDate()
}

/** Builds a deterministic amortization schedule; optional extra payments reduce principal and payoff time. */
export const generateLoanSchedule = (input: LoanScheduleInput) => {
  const currency = input.currency ?? 'EUR'
  const principal = roundMoney(input.principal, currency)
  const monthlyPayment = roundMoney(input.monthlyPayment, currency)
  const extraPayment = roundMoney(input.extraPayment ?? 0, currency)
  const upfrontFee = roundMoney(input.upfrontFee ?? 0, currency)
  const rate = input.annualRatePct / 100 / 12
  const interval = input.intervalMonths ?? 1
  const day = input.dayOfMonth ?? 1

  if (!Number.isFinite(principal) || principal <= 0) throw new Error('Loan principal must be greater than zero')
  if (!Number.isFinite(input.annualRatePct) || input.annualRatePct < 0) throw new Error('Annual interest rate must be zero or greater')
  if (!Number.isFinite(monthlyPayment) || monthlyPayment <= 0) throw new Error('Monthly payment must be greater than zero')
  if (!Number.isFinite(extraPayment) || extraPayment < 0) throw new Error('Extra payment cannot be negative')
  if (!Number.isFinite(upfrontFee) || upfrontFee < 0) throw new Error('Upfront loan fee cannot be negative')
  if (!validMonth(input.startMonth)) throw new Error('Loan start month must use YYYY-MM')
  if (!Number.isInteger(interval) || interval < 1 || interval > 12) throw new Error('Payment interval must be between 1 and 12 months')
  if (!Number.isInteger(day) || day < 1 || day > 31) throw new Error('Payment day must be between 1 and 31')

  let balance = principal
  const installments: LoanInstallment[] = []
  for (let index = 0; index < 600 && balance > 0; index++) {
    const key = shiftMonth(input.startMonth, index * interval)
    const interest = roundMoney(balance * rate * interval, currency)
    if (monthlyPayment <= interest) throw new Error('Payment must exceed the interest due each period')
    const regularPrincipal = Math.min(balance, subtractMoney(monthlyPayment, interest, currency))
    const afterRegular = subtractMoney(balance, regularPrincipal, currency)
    const extraApplied = Math.min(afterRegular, extraPayment)
    const principalPaid = addMoney(regularPrincipal, extraApplied, currency)
    const closingBalance = Math.max(0, subtractMoney(balance, principalPaid, currency))
    const payment = addMoney(interest, principalPaid, currency)
    installments.push({
      number: index + 1,
      date: `${key}-${String(Math.min(day, monthDays(key))).padStart(2, '0')}`,
      openingBalance: balance,
      payment,
      interest,
      principal: regularPrincipal,
      extraPayment: extraApplied,
      closingBalance,
    })
    balance = closingBalance
  }
  if (balance > 0) throw new Error('Loan schedule exceeds the 600-installment limit')
  return {
    installments,
    totalInterest: sumMoney(installments.map((row) => row.interest), currency),
    totalPaid: sumMoney(installments.map((row) => row.payment), currency),
    totalFees: upfrontFee,
    totalCost: addMoney(sumMoney(installments.map((row) => row.payment), currency), upfrontFee, currency),
    payoffDate: installments[installments.length - 1]?.date ?? null,
    installmentCount: installments.length,
  }
}
