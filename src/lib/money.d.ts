export const MAX_AMOUNT: number
export function fractionDigits(currency?: string): number
export function isValidAmount(value: unknown): value is number
export function normalizeSeparators(value: string, currency?: string): string
export function toMinorUnits(amount: number, currency?: string): number
export function fromMinorUnits(units: number, currency?: string): number
export function roundMoney(amount: number, currency?: string): number
export function addMoney(a: number, b: number, currency?: string): number
export function subtractMoney(a: number, b: number, currency?: string): number
export function sumMoney(values: number[], currency?: string): number
