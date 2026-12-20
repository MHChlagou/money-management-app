import { DEFAULT_CATEGORIES, emptyState, type AppState, type Category } from './types'
import { isValidAmount } from './money.js'

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'other'

/** An unreadable stored amount counts as zero: one bad record must never stop the whole app from rendering. */
const amountOrZero = (value: unknown) => (isValidAmount(value) ? value : 0)
const isMonthKey = (value: unknown) => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
const isDay = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }

/** Pure state migration logic, kept independent of React and browser storage for regression testing. */
export const migrate = (input: unknown): AppState => {
  const raw = (input ?? {}) as Record<string, unknown>
  const base = emptyState()
  const version = typeof raw.version === 'number' ? raw.version : 0
  // Migration must be pure: never append inferred legacy categories to the caller's object.
  const categories: Category[] = Array.isArray(raw.categories) && raw.categories.length
    ? (raw.categories as Category[]).map((category) => ({ ...category }))
    : DEFAULT_CATEGORIES.map((c) => ({ ...c }))
  const ensureCategory = (name: unknown): string => {
    const label = typeof name === 'string' && name.trim() ? name.trim() : 'Other'
    const found = categories.find((c) => c.name.toLowerCase() === label.toLowerCase())
    if (found) return found.id
    const created: Category = { id: slug(label), name: label, icon: '🏷️', color: '#64748b' }
    categories.push(created)
    return created.id
  }
  type LegacyItem = Record<string, unknown> & { category?: string; categoryId?: string }
  const monthRecords = Object.entries((raw.months ?? {}) as Record<string, Record<string, unknown>>)
  const firstMonth = monthRecords.map(([key]) => key).sort()[0] ?? thisMonth()
  const recurring = (Array.isArray(raw.recurring) ? (raw.recurring as LegacyItem[]) : []).map((r) => ({
    ...r,
    amount: amountOrZero(r.amount),
    startMonth: isMonthKey(r.startMonth) ? r.startMonth : firstMonth,
    categoryId: r.categoryId ?? ensureCategory(r.category),
    intervalMonths: typeof r.intervalMonths === 'number' ? r.intervalMonths : 1,
  })) as AppState['recurring']
  const months: AppState['months'] = {}
  for (const [key, m] of monthRecords) {
    const oneOffs = (Array.isArray(m.oneOffs) ? (m.oneOffs as LegacyItem[]) : []).map((e) => ({
      ...e,
      amount: amountOrZero(e.amount),
      date: isDay(e.date) ? e.date : `${key}-01`,
      categoryId: e.categoryId ?? ensureCategory(e.category),
    })) as AppState['months'][string]['oneOffs']
    months[key] = {
      salary: isValidAmount(m.salary) && (version >= 2 || m.salary > 0) ? m.salary : undefined,
      extraIncome: amountOrZero(m.extraIncome),
      // An override with an unreadable amount falls back to the recurring item's own amount.
      overrides: Object.fromEntries(Object.entries((m.overrides ?? {}) as AppState['months'][string]['overrides'])
        .map(([id, override]) => [id, override.amount === undefined || isValidAmount(override.amount) ? override : { ...override, amount: undefined }])),
      oneOffs,
      note: typeof m.note === 'string' ? m.note : undefined,
    }
  }
  return {
    ...base,
    currency: typeof raw.currency === 'string' ? raw.currency : base.currency,
    savingsGoalPct: typeof raw.savingsGoalPct === 'number' ? raw.savingsGoalPct : base.savingsGoalPct,
    defaultSalary: isValidAmount(raw.defaultSalary) ? raw.defaultSalary : base.defaultSalary,
    theme: raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'system' ? (raw.theme as AppState['theme']) : base.theme,
    categories, recurring, months,
    pots: (Array.isArray(raw.pots) ? (raw.pots as AppState['pots']) : []).map((pot) => ({
      ...pot,
      contributions: (Array.isArray(pot.contributions) ? pot.contributions : []).map((c) => ({ ...c, amount: amountOrZero(c.amount) })),
    })),
    accounts: Array.isArray(raw.accounts) ? (raw.accounts as AppState['accounts']) : [],
    ledger: Array.isArray(raw.ledger) ? (raw.ledger as AppState['ledger']) : [],
    language: raw.language === 'fr' || raw.language === 'en' ? raw.language : base.language,
    userName: typeof raw.userName === 'string' && raw.userName.trim() ? raw.userName.trim() : undefined,
    onboarded: typeof raw.onboarded === 'boolean' ? raw.onboarded : version > 0,
    version: 4,
  }
}
