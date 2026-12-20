/**
 * Currency-safe arithmetic helpers.
 *
 * The application currently persists decimal major-unit numbers for backwards compatibility.
 * These helpers normalize every arithmetic boundary to integer minor units, avoiding chained
 * IEEE-754 floating-point drift without forcing a destructive data migration.
 */
export function fractionDigits(currency = 'EUR') {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
  } catch {
    return 2
  }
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
