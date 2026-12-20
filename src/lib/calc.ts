import type { AppState, Category, MonthRecord, OneOffExpense, RecurringItem, RecurringKind, SavingsPot } from './types'
import { emptyMonth } from './types'
import { daysInMonth, lastMonths, monthKey, monthsBetween, monthsOfYear, shiftMonth, splitKey } from './months'
import { categoryName, t } from './i18n'
import { parseAmount } from './format'
import { addMoney, subtractMoney, sumMoney, roundMoney } from './money.js'

export interface ResolvedLine {
  id: string
  name: string
  categoryId: string
  kind: RecurringKind
  /** Amount charged this month (override wins over the template default). */
  amount: number
  defaultAmount: number
  intervalMonths: number
  dayOfMonth?: number
  skipped: boolean
  isLastMonth: boolean
}

export interface MonthSummary {
  income: number
  salary: number
  fixed: number
  variable: number
  expenses: number
  /** Net moved into savings pots this month. */
  setAside: number
  /** Income minus expenses: what was not spent, whether or not it went into a pot. */
  kept: number
  /** Kept minus what went into pots: what is still free to spend. */
  remaining: number
  savingsRate: number
  /** True when the salary shown is the default, not a value typed for this month. */
  usesDefaultSalary: boolean
}

export const getMonth = (state: AppState, key: string): MonthRecord => state.months[key] ?? emptyMonth()

export const monthSalary = (state: AppState, key: string) => state.months[key]?.salary ?? state.defaultSalary

export const hasData = (state: AppState, key: string) => {
  const m = state.months[key]
  return Boolean(m && (m.salary !== undefined || m.extraIncome || m.oneOffs.length || Object.keys(m.overrides).length))
}

/** First month the user entered anything for; earlier months were never tracked. */
const firstTrackedMonth = (state: AppState) => Object.keys(state.months).filter((key) => hasData(state, key)).sort()[0]

export const appliesToMonth = (item: RecurringItem, key: string) => {
  if (!item.active || item.startMonth > key || (item.endMonth && item.endMonth < key)) return false
  const interval = item.intervalMonths || 1
  return monthsBetween(item.startMonth, key) % interval === 0
}

export const resolveLines = (state: AppState, key: string): ResolvedLine[] => {
  const month = getMonth(state, key)
  return state.recurring
    .filter((item) => appliesToMonth(item, key))
    .map((item) => {
      const ov = month.overrides[item.id] ?? {}
      return {
        id: item.id,
        name: item.name,
        categoryId: item.categoryId,
        kind: item.kind,
        amount: ov.amount ?? item.amount,
        defaultAmount: item.amount,
        intervalMonths: item.intervalMonths || 1,
        dayOfMonth: item.dayOfMonth,
        skipped: ov.skipped ?? false,
        isLastMonth: item.endMonth === key || (item.endMonth !== undefined && monthsBetween(key, item.endMonth) < (item.intervalMonths || 1)),
      }
    })
    .sort((a, b) => b.amount - a.amount)
}

const sum = (xs: number[], currency = 'EUR') => sumMoney(xs, currency)

export const summarize = (state: AppState, key: string): MonthSummary => {
  const month = getMonth(state, key)
  const salary = monthSalary(state, key)
  const income = addMoney(salary, month.extraIncome, state.currency)
  const fixed = sum(resolveLines(state, key).filter((l) => !l.skipped).map((l) => l.amount), state.currency)
  const variable = sum(month.oneOffs.map((e) => e.amount), state.currency)
  const expenses = addMoney(fixed, variable, state.currency)
  const setAside = monthSetAside(state, key)
  const kept = subtractMoney(income, expenses, state.currency)
  return {
    income, salary, fixed, variable, expenses, setAside, kept,
    remaining: subtractMoney(kept, setAside, state.currency),
    savingsRate: income > 0 ? kept / income : 0,
    usesDefaultSalary: state.months[key]?.salary === undefined,
  }
}

/** Net contributions to all pots in a month. */
export const monthSetAside = (state: AppState, key: string) =>
  sum(state.pots.flatMap((p) => p.contributions.filter((c) => c.date.startsWith(key)).map((c) => c.amount)), state.currency)

export const potBalance = (pot: SavingsPot, currency = 'EUR') => sum(pot.contributions.map((c) => c.amount), currency)

export const potMonthTotal = (pot: SavingsPot, key: string, currency = 'EUR') => sum(pot.contributions.filter((c) => c.date.startsWith(key)).map((c) => c.amount), currency)

export const totalSaved = (state: AppState) => sum(state.pots.map((pot) => potBalance(pot, state.currency)), state.currency)

export interface CategoryTotal { category: Category; amount: number; share: number; budget?: number }

export const categoryById = (state: AppState, id: string): Category => {
  const c = state.categories.find((c) => c.id === id)
  return c ? { ...c, name: categoryName(c.id, c.name) } : { id, name: categoryName('other', 'Other'), icon: '📦', color: '#64748b' }
}

export const byCategory = (state: AppState, key: string): CategoryTotal[] => {
  const totals = new Map<string, number>()
  const add = (id: string, amt: number) => totals.set(id, addMoney(totals.get(id) ?? 0, amt, state.currency))
  resolveLines(state, key).filter((l) => !l.skipped).forEach((l) => add(l.categoryId, l.amount))
  getMonth(state, key).oneOffs.forEach((e) => add(e.categoryId, e.amount))
  const total = sum([...totals.values()], state.currency)
  return [...totals.entries()]
    .map(([id, amount]) => {
      const category = categoryById(state, id)
      return { category, amount, share: total > 0 ? amount / total : 0, budget: category.budget }
    })
    .sort((a, b) => b.amount - a.amount)
}

/** Effective budget for a month, including unused allowance carried forward within the same year, from the first tracked month. */
export const budgetAllowance = (state: AppState, category: Category, key: string): number => {
  const base = category.budget ?? 0
  if (!category.rollover || base <= 0) return base
  const first = firstTrackedMonth(state)
  if (!first) return base
  const { year, month } = splitKey(key)
  let carry = 0
  for (const previousKey of monthsOfYear(year).slice(0, month - 1).filter((k) => k >= first)) {
    const allowance = addMoney(base, carry, state.currency)
    const spent = byCategory(state, previousKey).find((entry) => entry.category.id === category.id)?.amount ?? 0
    carry = Math.max(0, subtractMoney(allowance, spent, state.currency))
  }
  return addMoney(base, carry, state.currency)
}

/** Budget status for every category that has a budget, whether or not anything was spent. */
export const budgetStatus = (state: AppState, key: string): CategoryTotal[] => {
  const spent = new Map(byCategory(state, key).map((c) => [c.category.id, c.amount]))
  return state.categories
    .filter((c) => c.budget && c.budget > 0)
    .map((c) => { const budget = budgetAllowance(state, c, key); return { category: c, amount: spent.get(c.id) ?? 0, share: budget > 0 ? (spent.get(c.id) ?? 0) / budget : 0, budget } })
    .sort((a, b) => b.share - a.share)
}



export interface AnnualBudgetTotal {
  category: Category
  annualBudget: number
  budgetToDate: number
  spentToDate: number
  projectedAnnualSpend: number
  projectedVariance: number
  monthsElapsed: number
}

/** Category budgets to date and a straight-line full-year projection, both counted from the first tracked month of the year. */
export const annualBudgetStatus = (state: AppState, year: number, throughMonth = 12): AnnualBudgetTotal[] => {
  const lastMonth = Number.isFinite(throughMonth) ? Math.max(1, Math.min(12, Math.floor(throughMonth))) : 12
  const keysToDate = monthsOfYear(year).slice(0, lastMonth)
  const first = firstTrackedMonth(state)
  const tracked = first ? keysToDate.filter((key) => key >= first) : []
  // Nothing typed in yet for this period: recurring costs alone still give a useful projection.
  const keys = tracked.length > 0 ? tracked : keysToDate
  const elapsed = keys.length
  return state.categories
    .filter((category) => (category.budget ?? 0) > 0)
    .map((category) => {
      const spent = keys.map((key) =>
        byCategory(state, key).find((entry) => entry.category.id === category.id)?.amount ?? 0)
      // Rollover changes the current month's available allowance, not the annual allocation.
      const annualBudget = roundMoney((category.budget ?? 0) * 12, state.currency)
      const budgetToDate = roundMoney((category.budget ?? 0) * elapsed, state.currency)
      const spentToDate = sumMoney(spent, state.currency)
      const projectedAnnualSpend = roundMoney((spentToDate / elapsed) * 12, state.currency)
      return {
        category,
        annualBudget,
        budgetToDate,
        spentToDate,
        projectedAnnualSpend,
        projectedVariance: subtractMoney(projectedAnnualSpend, annualBudget, state.currency),
        monthsElapsed: elapsed,
      }
    })
    .sort((a, b) => b.projectedVariance - a.projectedVariance)
}

/** Emergency savings coverage based on marked emergency pots and essential-category spending in completed prior months. */
export const emergencyFundCoverage = (state: AppState, endMonth: string, lookbackMonths = 3) => {
  const lookback = Number.isFinite(lookbackMonths) ? Math.max(1, Math.min(24, Math.floor(lookbackMonths))) : 3
  const balance = sumMoney(state.pots.filter((pot) => pot.isEmergencyFund).map((pot) => potBalance(pot, state.currency)), state.currency)
  const previousMonths = Array.from({ length: lookback }, (_, index) => shiftMonth(endMonth, -(index + 1)))
  const spending = previousMonths.map((key) => byCategory(state, key))
  // Months before the first recorded expense are not months of zero spending, so they do not lower the average.
  const trackedMonths = spending.findLastIndex((entries) => entries.length > 0) + 1
  const essentialSpending = spending.map((entries) =>
    sumMoney(entries.filter((entry) => entry.category.essential).map((entry) => entry.amount), state.currency))
  const totalEssential = sumMoney(essentialSpending, state.currency)
  const monthlyEssentialSpend = trackedMonths > 0 ? roundMoney(totalEssential / trackedMonths, state.currency) : 0
  return {
    balance,
    monthlyEssentialSpend,
    coverageMonths: monthlyEssentialSpend > 0 ? Math.round((balance / monthlyEssentialSpend) * 10) / 10 : null,
    lookbackMonths: lookback,
  }
}

export interface TrendPoint { key: string; summary: MonthSummary }

export const trend = (state: AppState, endKey: string, n = 6): TrendPoint[] =>
  lastMonths(endKey, n).map((key) => ({ key, summary: summarize(state, key) }))

export const yearTrend = (state: AppState, key: string): TrendPoint[] =>
  monthsOfYear(splitKey(key).year).map((k) => ({ key: k, summary: summarize(state, k) }))

export const byKind = (lines: ResolvedLine[], currency = 'EUR') => {
  const out: Record<RecurringKind, number> = { subscription: 0, credit: 0, bill: 0, other: 0 }
  lines.filter((l) => !l.skipped).forEach((l) => { out[l.kind] = addMoney(out[l.kind], l.amount, currency) })
  return out
}

/** Recurring payments due within the next `days` days from today, crossing into next month if needed. */
export const upcomingPayments = (state: AppState, days = 7, now = new Date()): (DayEntry & { monthKey: string })[] => {
  const windowDays = Number.isFinite(days) ? Math.max(0, Math.floor(days)) : 0
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const end = new Date(start)
  end.setDate(end.getDate() + windowDays)
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1)
  const out: (DayEntry & { monthKey: string })[] = []

  while (cursor <= end) {
    const key = monthKey(cursor)
    const from = cursor.getFullYear() === start.getFullYear() && cursor.getMonth() === start.getMonth() ? start.getDate() : 1
    const to = cursor.getFullYear() === end.getFullYear() && cursor.getMonth() === end.getMonth() ? end.getDate() : daysInMonth(key)
    ;[...entriesByDay(state, key).entries()]
      .filter(([day]) => day >= from && day <= to)
      .forEach(([, entries]) => entries
        .filter((entry) => entry.source === 'recurring')
        .forEach((entry) => out.push({ ...entry, monthKey: key })))
    cursor.setMonth(cursor.getMonth() + 1)
  }

  return out.sort((a, b) => (a.monthKey + String(a.day).padStart(2, '0')).localeCompare(b.monthKey + String(b.day).padStart(2, '0')))
}

/** Everything that hits the account on a given day of the month, for the calendar. */
export interface DayEntry {
  id: string
  name: string
  amount: number
  categoryId: string
  source: 'recurring' | 'oneoff'
  day: number
}

export const entriesByDay = (state: AppState, key: string): Map<number, DayEntry[]> => {
  const map = new Map<number, DayEntry[]>()
  const last = daysInMonth(key)
  const push = (e: DayEntry) => map.set(e.day, [...(map.get(e.day) ?? []), e])
  resolveLines(state, key).filter((l) => !l.skipped).forEach((l) =>
    push({ id: l.id, name: l.name, amount: l.amount, categoryId: l.categoryId, source: 'recurring', day: Math.min(l.dayOfMonth ?? 1, last) }))
  getMonth(state, key).oneOffs.forEach((e) =>
    push({ id: e.id, name: e.name, amount: e.amount, categoryId: e.categoryId, source: 'oneoff', day: Number(e.date.slice(8, 10)) }))
  return map
}

/** Monthly-equivalent cost of a recurring item, for "what does this really cost per month". */
export const monthlyEquivalent = (item: RecurringItem, currency = 'EUR') => roundMoney(item.amount / (item.intervalMonths || 1), currency)

export interface SpendingPace {
  /** Days left in the month, today included. 0 for past months. */
  daysLeft: number
  /** What can be spent per day from now on so the month ends at zero. */
  perDay: number
  isCurrent: boolean
  /**
   * Current month only: how far one-off spending so far is below (positive) or above (negative) an even pace
   * through the money left for one-offs after fixed costs and savings. Null when there is no such money.
   */
  ahead: number | null
}

/** Safe daily spend for the rest of the month, and whether one-off spending is ahead of or behind an even pace. */
export const spendingPace = (state: AppState, key: string, now = new Date()): SpendingPace => {
  const s = summarize(state, key)
  const nowKey = monthKey(now)
  const days = daysInMonth(key)
  const isCurrent = key === nowKey
  const daysLeft = isCurrent ? days - now.getDate() + 1 : key > nowKey ? days : 0
  const perDay = daysLeft > 0 ? Math.max(0, s.remaining) / daysLeft : 0
  const flexible = subtractMoney(subtractMoney(s.income, s.fixed, state.currency), s.setAside, state.currency)
  if (!isCurrent || flexible <= 0) return { daysLeft, perDay, isCurrent, ahead: null }
  const today = now.getDate()
  const spentSoFar = sum(getMonth(state, key).oneOffs.filter((e) => Number(e.date.slice(8, 10)) <= today).map((e) => e.amount), state.currency)
  return { daysLeft, perDay, isCurrent, ahead: subtractMoney(roundMoney(flexible * (today / days), state.currency), spentSoFar, state.currency) }
}

/** One point per day with what is left after everything dated up to and including that day. Day 0 is the start. */
export interface BalancePoint { day: number; balance: number; out: number; entries: DayEntry[] }

/** The month as a draining balance: income at the start, minus expenses and pot moves on the day they happen. */
export const dailyBalance = (state: AppState, key: string): BalancePoint[] => {
  const income = summarize(state, key).income
  const byDay = entriesByDay(state, key)
  const potsByDay = new Map<number, number>()
  state.pots.forEach((p) => p.contributions.filter((c) => c.date.startsWith(key)).forEach((c) => {
    const d = Number(c.date.slice(8, 10))
    potsByDay.set(d, addMoney(potsByDay.get(d) ?? 0, c.amount, state.currency))
  }))
  const points: BalancePoint[] = [{ day: 0, balance: income, out: 0, entries: [] }]
  let balance = income
  for (let d = 1; d <= daysInMonth(key); d++) {
    const entries = byDay.get(d) ?? []
    const out = addMoney(sum(entries.map((e) => e.amount), state.currency), potsByDay.get(d) ?? 0, state.currency)
    balance = subtractMoney(balance, out, state.currency)
    points.push({ day: d, balance, out, entries })
  }
  return points
}

export interface ForecastMonth {
  key: string
  summary: MonthSummary
  /** Recurring items whose last payment falls in this month. */
  ending: RecurringItem[]
  /** Non-monthly charges (quarterly, yearly) that land in this month. */
  lumps: ResolvedLine[]
}

/** The next `n` months after `fromKey`, projected from default salary, recurring costs and anything already entered. */
export const forecast = (state: AppState, fromKey: string, n = 6): ForecastMonth[] =>
  Array.from({ length: n }, (_, i) => shiftMonthKey(fromKey, i + 1)).map((key) => ({
    key,
    summary: summarize(state, key),
    ending: state.recurring.filter((r) => r.active && r.endMonth === key),
    lumps: resolveLines(state, key).filter((l) => l.intervalMonths > 1 && !l.skipped),
  }))

export type SearchHit =
  | { kind: 'oneoff'; expense: OneOffExpense; category: Category }
  | { kind: 'recurring'; item: RecurringItem; category: Category }

/** Every one-off and recurring line whose name, category or exact amount matches. Newest one-offs first. */
export const searchEntries = (state: AppState, query: string, limit = 30): SearchHit[] => {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const amount = /\d/.test(q) ? parseAmount(q) : 0
  const matches = (name: string, category: Category, value: number) =>
    name.toLowerCase().includes(q) || category.name.toLowerCase().includes(q) || (amount > 0 && Math.abs(value - amount) < 0.005)
  const recurring: SearchHit[] = state.recurring
    .map((item) => ({ kind: 'recurring' as const, item, category: categoryById(state, item.categoryId) }))
    .filter((h) => matches(h.item.name, h.category, h.item.amount))
  const oneOffs: SearchHit[] = Object.values(state.months).flatMap((m) => m.oneOffs)
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((expense) => ({ kind: 'oneoff' as const, expense, category: categoryById(state, expense.categoryId) }))
    .filter((h) => matches(h.expense.name, h.category, h.expense.amount))
  return [...recurring, ...oneOffs].slice(0, limit)
}

export interface RecentExpense { name: string; amount: number; categoryId: string }

/** The most recent one-offs with distinct names, for one-tap quick add. */
export const recentExpenses = (state: AppState, limit = 6): RecentExpense[] => {
  const seen = new Set<string>()
  const out: RecentExpense[] = []
  const all = Object.values(state.months).flatMap((m) => m.oneOffs).sort((a, b) => b.date.localeCompare(a.date))
  for (const e of all) {
    const name = e.name.trim().toLowerCase()
    if (seen.has(name)) continue
    seen.add(name)
    out.push({ name: e.name, amount: e.amount, categoryId: e.categoryId })
    if (out.length === limit) break
  }
  return out
}

/** Progress of a credit with an end month: payments made, payments left, remaining balance. */
export const creditProgress = (item: RecurringItem, nowKey: string, currency = 'EUR') => {
  if (!item.endMonth) return null
  const interval = item.intervalMonths || 1
  const total = Math.floor(monthsBetween(item.startMonth, item.endMonth) / interval) + 1
  // Counts every charge month up to and including the current one, since this month's payment is already in the budget.
  const done = nowKey < item.startMonth ? 0 : Math.min(total, Math.floor(monthsBetween(item.startMonth, nowKey) / interval) + 1)
  const left = Math.max(0, total - done)
  return { total, done, left, remaining: roundMoney(left * item.amount, currency), ratio: total > 0 ? done / total : 0 }
}

/** Next month key on or after `fromKey` in which the item is charged, or null if it has ended. */
export const nextCharge = (item: RecurringItem, fromKey: string): string | null => {
  if (!item.active) return null
  const interval = item.intervalMonths || 1
  let key = item.startMonth
  if (fromKey > key) {
    const steps = Math.ceil(monthsBetween(item.startMonth, fromKey) / interval)
    key = shiftMonthKey(item.startMonth, steps * interval)
  }
  return item.endMonth && key > item.endMonth ? null : key
}

const shiftMonthKey = (key: string, delta: number) => {
  const { year, month } = splitKey(key)
  const d = new Date(year, month - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Category totals with the change versus the previous month. */
export const categoryDeltas = (state: AppState, key: string) => {
  const prev = new Map(byCategory(state, shiftMonthKey(key, -1)).map((c) => [c.category.id, c.amount]))
  return byCategory(state, key).map((c) => {
    const before = prev.get(c.category.id) ?? 0
    return { ...c, before, delta: subtractMoney(c.amount, before, state.currency), deltaRatio: before > 0 ? subtractMoney(c.amount, before, state.currency) / before : null }
  })
}

/** Flat list of every expense line across all months, for CSV export. */
export const allTransactions = (state: AppState, now = new Date()) => {
  // Every month from the earliest record or recurring start up to the latest record or supplied date (capped at 10 years).
  const nowKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const candidates = [...Object.keys(state.months), ...state.recurring.map((r) => r.startMonth), nowKey].filter((k) => /^\d{4}-\d{2}$/.test(k)).sort()
  const first = candidates[0] ?? nowKey
  const last = candidates[candidates.length - 1] ?? nowKey
  const span = Math.min(120, monthsBetween(first, last))
  const sorted = Array.from({ length: span + 1 }, (_, i) => shiftMonthKey(first, i))
  const rows: { month: string; date: string; name: string; category: string; type: 'recurring' | 'one-off' | 'savings' | 'income' | 'expense' | 'transfer' | 'adjustment'; amount: number; account?: string }[] = []
  state.pots.forEach((p) => p.contributions.forEach((c) => rows.push({ month: c.date.slice(0, 7), date: c.date, name: c.note ? `${p.name}: ${c.note}` : p.name, category: t('cat.savings'), type: 'savings', amount: c.amount })))
  state.ledger.forEach((entry) => {
    const account = state.accounts.find((item) => item.id === entry.accountId)
    rows.push({
      month: entry.date.slice(0, 7), date: entry.date, name: entry.description,
      category: entry.categoryId ? categoryById(state, entry.categoryId).name : entry.type,
      type: entry.type,
      // Expenses are positive everywhere in the export; the type column gives the direction.
      amount: entry.type === 'expense' ? Math.abs(entry.amount) : entry.amount, account: account?.name ?? '',
    })
  })
  for (const key of sorted) {
    resolveLines(state, key).filter((l) => !l.skipped).forEach((l) =>
      rows.push({ month: key, date: `${key}-${String(Math.min(l.dayOfMonth ?? 1, daysInMonth(key))).padStart(2, '0')}`, name: l.name, category: categoryById(state, l.categoryId).name, type: 'recurring', amount: l.amount }))
    getMonth(state, key).oneOffs.forEach((e) =>
      rows.push({ month: key, date: e.date, name: e.name, category: categoryById(state, e.categoryId).name, type: 'one-off', amount: e.amount }))
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date))
}
