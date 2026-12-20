import { getLocale } from './i18n'
import { fractionDigits, isValidAmount, normalizeSeparators } from './money.js'
import { getState } from './store'

/** Shows as many decimals as the currency has: two for EUR, three for TND, none for JPY. `compact` drops them. */
export const formatMoney = (amount: number, currency: string, opts: { compact?: boolean } = {}) => {
  const digits = opts.compact ? 0 : fractionDigits(currency)
  try {
    return new Intl.NumberFormat(getLocale(), {
      style: 'currency',
      currency,
      maximumFractionDigits: digits,
      minimumFractionDigits: digits,
    }).format(amount)
  } catch {
    return `${amount.toFixed(digits)} ${currency}`
  }
}

/** Full precision for ordinary amounts, no decimals once the string gets long (six figures and up). */
export const formatMoneyFit = (amount: number, currency: string) => {
  const full = formatMoney(amount, currency)
  return full.length > 11 ? formatMoney(amount, currency, { compact: true }) : full
}

export const formatPct = (ratio: number) => {
  try { return new Intl.NumberFormat(getLocale(), { style: 'percent', maximumFractionDigits: 0 }).format(ratio) } catch { return `${Math.round(ratio * 100)}%` }
}

/**
 * Parse user input leniently: "1234.50", "1 234,50", "1,234.56", "1.234,56" and "3,000" all work.
 * In currencies with three decimals, such as TND, "12,500" is twelve and a half.
 */
export const parseAmount = (raw: string, currency = getState().currency) => {
  const n = Number.parseFloat(normalizeSeparators(raw.replace(/[^\d.,-]/g, ''), currency))
  return isValidAmount(n) ? n : 0
}
