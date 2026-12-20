/**
 * Currency-safe arithmetic helpers.
 *
 * The application currently persists decimal major-unit numbers for backwards compatibility.
 * These helpers normalize every arithmetic boundary to integer minor units, avoiding chained
 * IEEE-754 floating-point drift without forcing a destructive data migration.
 */
const digitsByCurrency = new Map()

/** Cached: building an Intl.NumberFormat per amount made the Insights page take hundreds of milliseconds. */
export function fractionDigits(currency = 'EUR') {
  let digits = digitsByCurrency.get(currency)
  if (digits === undefined) {
    try {
      digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
    } catch {
      digits = 2
    }
    digitsByCurrency.set(currency, digits)
  }
  return digits
}

/** Largest single amount accepted, so that totals stay within the safe integer range in every currency. */
export const MAX_AMOUNT = 10_000_000_000

export function isValidAmount(value) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_AMOUNT
}

/**
 * Turns "1 234,50"-style digits (spaces already removed) into a plain decimal string.
 * The last separator is the decimal point, except when the groups can only be thousands: "1,234,567",
 * or three digits after a lone separator in a currency that does not use three decimals ("3,000" EUR, not TND).
 */
export function normalizeSeparators(value, currency = 'EUR') {
  const separators = (value.match(/[.,]/g) ?? []).length
  if (separators === 0) return value
  const index = Math.max(value.lastIndexOf('.'), value.lastIndexOf(','))
  const decimals = value.length - index - 1
  const onlyThousands = separators === 1
    ? decimals === 3 && fractionDigits(currency) !== 3
    : /^-?\d{1,3}(?:(?:,\d{3})+|(?:\.\d{3})+)$/.test(value)
  if (onlyThousands) return value.replace(/[.,]/g, '')
  return `${value.slice(0, index).replace(/[.,]/g, '')}.${value.slice(index + 1)}`
}

export function toMinorUnits(amount, currency = 'EUR') {
  if (!Number.isFinite(amount)) throw new TypeError('Money amount must be a finite number')
  const factor = 10 ** fractionDigits(currency)
  const units = Math.sign(amount) * Math.round((Math.abs(amount) + Number.EPSILON) * factor)
  if (!Number.isSafeInteger(units)) throw new RangeError('Money amount exceeds the safe integer range')
  return units
}

export function fromMinorUnits(units, currency = 'EUR') {
  if (!Number.isSafeInteger(units)) throw new TypeError('Minor units must be a safe integer')
  return units / (10 ** fractionDigits(currency))
}

export function roundMoney(amount, currency = 'EUR') {
  return fromMinorUnits(toMinorUnits(amount, currency), currency)
}

export function addMoney(a, b, currency = 'EUR') {
  return fromMinorUnits(toMinorUnits(a, currency) + toMinorUnits(b, currency), currency)
}

export function subtractMoney(a, b, currency = 'EUR') {
  return fromMinorUnits(toMinorUnits(a, currency) - toMinorUnits(b, currency), currency)
}

export function sumMoney(values, currency = 'EUR') {
  const total = values.reduce((sum, value) => sum + toMinorUnits(value, currency), 0)
  if (!Number.isSafeInteger(total)) throw new RangeError('Money total exceeds the safe integer range')
  return fromMinorUnits(total, currency)
}
