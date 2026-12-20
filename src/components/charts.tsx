import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend, ReferenceLine } from 'recharts'
import type { CategoryTotal, TrendPoint } from '../lib/calc'
import { formatMoney } from '../lib/format'
import { formatMonth, monthName, splitKey } from '../lib/months'
import { t } from '../lib/i18n'

/* Series colours are CSS vars defined per theme in index.css. Text and grid use currentColor, so dark mode just works. */
const INCOME = 'var(--chart-income)'
const EXPENSES = 'var(--chart-expenses)'
const KEPT = 'var(--chart-kept)'

function TooltipBox({ active, payload, label, currency }: { active?: boolean; payload?: { name: string; value: number; color?: string }[]; label?: string; currency: string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-lg bg-surface px-3 py-2 text-xs shadow-lg ring-1 ring-hairline">
      <div className="mb-1 font-semibold">{label}</div>
      {payload.map((p) => (
        <div key={p.name} className="flex items-center gap-2">
          <span className="size-2 rounded-sm" style={{ background: p.color }} />
          <span className="text-muted">{p.name}</span>
          <span className="ml-auto tabular-nums font-medium">{formatMoney(p.value, currency)}</span>
        </div>
      ))}
    </div>
  )
}

const axisStyle = { fontSize: 11, fill: 'currentColor' }
/** Short axis ticks: 2.4k instead of a full currency string that would not fit. */
const shortNum = (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(Math.abs(v) % 1000 ? 1 : 0)}k` : String(Math.round(v)))

/** Grouped bars: income vs expenses per month, with a hover/tap tooltip. */
export function TrendChart({ points, currency, highlight }: { points: TrendPoint[]; currency: string; highlight: string }) {
  const kIncome = t('chart.income'), kExpenses = t('chart.expenses')
  const data = points.map((p) => ({ key: p.key, label: formatMonth(p.key, 'short'), [kIncome]: p.summary.income, [kExpenses]: p.summary.expenses }))
  return (
    <div className="h-56 text-muted">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={2} barCategoryGap="25%">
          <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
          <XAxis dataKey="label" tick={axisStyle} tickLine={false} axisLine={false} />
          <YAxis tick={axisStyle} tickLine={false} axisLine={false} width={36} tickFormatter={shortNum} />
          <Tooltip content={<TooltipBox currency={currency} />} cursor={{ fill: 'currentColor', fillOpacity: 0.06 }} />
          <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey={kIncome} fill={INCOME} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((d) => <Cell key={d.key} fillOpacity={d.key === highlight ? 1 : 0.6} />)}
          </Bar>
          <Bar dataKey={kExpenses} fill={EXPENSES} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((d) => <Cell key={d.key} fillOpacity={d.key === highlight ? 1 : 0.6} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Money kept per month across a full year; negative months show in the expenses colour. */
export function YearChart({ points, currency, highlight }: { points: TrendPoint[]; currency: string; highlight: string }) {
  const kKept = t('chart.kept')
  const data = points.map((p) => ({ key: p.key, label: monthName(splitKey(p.key).month), [kKept]: p.summary.income > 0 ? p.summary.kept : 0 }))
  return (
    <div className="h-44 text-muted">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
          <XAxis dataKey="label" tick={axisStyle} tickLine={false} axisLine={false} interval={0} />
          <YAxis tick={axisStyle} tickLine={false} axisLine={false} width={36} tickFormatter={shortNum} />
          <Tooltip content={<TooltipBox currency={currency} />} cursor={{ fill: 'currentColor', fillOpacity: 0.06 }} />
          <Bar dataKey={kKept} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((d) => <Cell key={d.key} fill={(d[kKept] as number) < 0 ? EXPENSES : KEPT} fillOpacity={d.key === highlight ? 1 : 0.65} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Donut of spending by category. Beyond six slices the rest folds into "Other" so colours stay distinguishable. */
export function CategoryDonut({ totals, currency }: { totals: CategoryTotal[]; currency: string }) {
  // When slices fold, the real "Other" category folds with them so the legend never shows "Other" twice.
  const named = totals.length > 6 ? totals.filter((t) => t.category.id !== 'other') : totals
  const top = named.slice(0, 6)
  const rest = totals.filter((t) => !top.includes(t))
  const data = [
    ...top.map((t) => ({ id: t.category.id, name: t.category.name, value: t.amount, color: t.category.color })),
    ...(rest.length ? [{ id: 'folded-other', name: t('ins.other'), value: rest.reduce((a, t) => a + t.amount, 0), color: 'var(--color-mist-400)' }] : []),
  ]
  const total = data.reduce((a, d) => a + d.value, 0)
  return (
    <div className="flex flex-col items-center gap-4 min-[420px]:flex-row min-[420px]:gap-3">
      <div className="relative h-44 w-44 shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={52} outerRadius={80} paddingAngle={2} strokeWidth={0} isAnimationActive={false}>
              {data.map((d) => <Cell key={d.id} fill={d.color} />)}
            </Pie>
            <Tooltip content={<TooltipBox currency={currency} />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-[11px] text-muted">{t('ins.total')}</span>
          <span className="text-sm font-semibold tabular-nums">{formatMoney(total, currency, { compact: true })}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-1.5 text-xs">
        {data.map((d) => (
          <li key={d.id} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-sm" style={{ background: d.color }} />
            <span className="min-w-0 truncate">{d.name}</span>
            <span className="ml-auto shrink-0 tabular-nums text-muted">{Math.round((d.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}


/** Month-end net worth over time; negative balances remain visible below zero. */
export function NetWorthChart({ points, currency }: { points: { key: string; netWorth: number }[]; currency: string }) {
  const data = points.map((point) => ({ key: point.key, label: formatMonth(point.key, 'short'), netWorth: point.netWorth }))
  return (
    <div className="h-48 text-muted">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
          <XAxis dataKey="label" tick={axisStyle} tickLine={false} axisLine={false} />
          <YAxis tick={axisStyle} tickLine={false} axisLine={false} width={42} tickFormatter={shortNum} />
          <ReferenceLine y={0} stroke="currentColor" strokeOpacity={0.35} />
          <Tooltip content={<TooltipBox currency={currency} />} cursor={{ fill: 'currentColor', fillOpacity: 0.06 }} />
          <Bar dataKey="netWorth" name={t('ins.netWorth')} radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((point) => <Cell key={point.key} fill={point.netWorth < 0 ? EXPENSES : KEPT} fillOpacity={0.8} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
