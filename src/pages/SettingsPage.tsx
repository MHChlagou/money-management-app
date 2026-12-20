import { useEffect, useRef, useState } from 'react'
import { version } from '../../package.json'
import { ChevronRight, Download, FileSpreadsheet, Plus, Trash2, Upload } from 'lucide-react'
import { AmountInput, Button, Card, CategoryDot, cx, Field, IconButton, Input, Modal, PageHeader, SectionTitle, Segmented, Select } from '../components/ui'
import { getState, migrate, replaceState, setState, useAppState } from '../lib/store'
import { createBackup, parseBackupText } from '../lib/backup'
import { restoreSnapshot } from '../lib/storageRecovery'
import { readIndexedDbSnapshot } from '../lib/indexedDb.js'
import { allTransactions } from '../lib/calc'
import { CATEGORY_COLORS, emptyState, type Category, type Language, type Theme } from '../lib/types'
import { formatMoneyFit, parseAmount } from '../lib/format'
import { fractionDigits } from '../lib/money.js'
import { sampleState } from '../lib/sample'
import { showToast } from '../lib/toast'
import { askConfirm } from '../lib/confirm'
import { newId } from '../lib/id'
import { categoryName, useT } from '../lib/i18n'
import { CURRENCIES } from '../components/WelcomeSheet'

const ICONS = ['🏠', '💡', '🛒', '🚗', '🛡️', '🏦', '🎬', '❤️', '🍽️', '🛍️', '✈️', '📦', '📱', '🎓', '👶', '🐶', '💇', '🎁', '☕', '🎮', '📚', '💪', '🧾', '🏷️']

/**
 * Turns what was typed in the savings goal field into the percentage to store. Runs on blur and Enter.
 * Empty or unreadable input keeps the current goal; anything else is rounded to a whole percent and clamped to 0-100.
 */
const parseGoalPct = (raw: string, current: number): number => {
  const value = Number.parseFloat(raw)
  if (!Number.isFinite(value)) return current
  return Math.min(100, Math.max(0, Math.round(value)))
}

export function SettingsPage() {
  const state = useAppState()
  const t = useT()
  const fileRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [indexedSnapshot, setIndexedSnapshot] = useState<{ savedAt: string } | null>(null)
  const [snapshotLoading, setSnapshotLoading] = useState(false)
  useEffect(() => {
    let active = true
    readIndexedDbSnapshot().then((snapshot) => {
      if (active) setIndexedSnapshot(snapshot ? { savedAt: snapshot.savedAt } : null)
    })
    return () => { active = false }
  }, [])
  const [editingCat, setEditingCat] = useState<Category | 'new' | null>(null)
  const [salaryDraft, setSalaryDraft] = useState(state.defaultSalary ? String(state.defaultSalary) : '')
  const [nameDraft, setNameDraft] = useState(state.userName ?? '')
  const [goalDraft, setGoalDraft] = useState(String(state.savingsGoalPct))
  const commitGoal = () => {
    const pct = parseGoalPct(goalDraft, state.savingsGoalPct)
    setState((s) => ({ ...s, savingsGoalPct: pct }))
    setGoalDraft(String(pct))
  }

  const download = (content: string, type: string, ext: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }))
    Object.assign(document.createElement('a'), { href: url, download: `reserve-${new Date().toISOString().slice(0, 10)}.${ext}` }).click()
    URL.revokeObjectURL(url)
  }
  const exportJson = () => download(JSON.stringify(createBackup(getState(), version), null, 2), 'application/json', 'json')
  const restoreIndexedDb = async () => {
    setSnapshotLoading(true)
    try {
      const snapshot = await readIndexedDbSnapshot()
      if (!snapshot) {
        setIndexedSnapshot(null)
        setMsg(t('set.indexedUnavailable'))
        return
      }
      setIndexedSnapshot({ savedAt: snapshot.savedAt })
      if (!(await askConfirm(t('set.indexedRestoreConfirm', { date: new Date(snapshot.savedAt).toLocaleString() }), { confirmLabel: t('confirm.replace'), danger: true }))) return
      restoreSnapshot(snapshot.state, replaceState)
      setMsg(t('set.restored'))
    } catch (e) {
      setMsg(t('set.importFailed', { error: (e as Error).message }))
    } finally {
      setSnapshotLoading(false)
    }
  }

  const exportCsv = () => {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`
    const rows = allTransactions(getState())
    const decimals = Math.max(2, fractionDigits(getState().currency))
    download(['month,date,name,category,type,amount,account', ...rows.map((r) => [r.month, r.date, r.name, r.category, r.type, r.amount.toFixed(decimals), r.account ?? ''].map(esc).join(','))].join('\n'), 'text/csv', 'csv')
  }

  const importJson = async (file: File) => {
    try {
      const parsed = parseBackupText(await file.text())
      if (!(await askConfirm(t('set.replaceConfirm'), { confirmLabel: t('confirm.replace'), danger: true }))) return
      replaceState({ ...migrate(parsed), onboarded: true })
      setMsg(t('set.restored'))
    } catch (e) {
      setMsg(t('set.importFailed', { error: (e as Error).message }))
    }
  }

  const reset = async () => {
    if (!(await askConfirm(t('set.deleteConfirm'), { confirmLabel: t('set.deleteAll'), danger: true }))) return
    replaceState({ ...emptyState(), language: state.language, onboarded: true })
    setMsg(t('set.cleared'))
  }

  const usage = (id: string) =>
    state.recurring.filter((r) => r.categoryId === id).length + Object.values(state.months).reduce((a, m) => a + m.oneOffs.filter((e) => e.categoryId === id).length, 0)

  const saveCategory = (c: Category) => {
    setState((s) => ({ ...s, categories: s.categories.some((x) => x.id === c.id) ? s.categories.map((x) => (x.id === c.id ? c : x)) : [...s.categories, c] }))
    setEditingCat(null)
  }
  const deleteCategory = async (c: Category) => {
    const n = usage(c.id)
    if (n > 0 && !(await askConfirm(t('cat.deleteConfirm', { n, name: categoryName(c.id, c.name) }), { confirmLabel: t('common.delete'), danger: true }))) return
    const before = getState()
    const index = before.categories.findIndex((x) => x.id === c.id)
    const movedRecurring = new Set(before.recurring.filter((r) => r.categoryId === c.id).map((r) => r.id))
    const movedOneOffs = new Set(Object.values(before.months).flatMap((m) => m.oneOffs.filter((e) => e.categoryId === c.id).map((e) => e.id)))
    setState((s) => ({
      ...s,
      categories: s.categories.filter((x) => x.id !== c.id),
      recurring: s.recurring.map((r) => (r.categoryId === c.id ? { ...r, categoryId: 'other' } : r)),
      months: Object.fromEntries(Object.entries(s.months).map(([k, m]) => [k, { ...m, oneOffs: m.oneOffs.map((e) => (e.categoryId === c.id ? { ...e, categoryId: 'other' } : e)) }])),
    }))
    setEditingCat(null)
    // Undo puts the category back in place and moves back only the lines that are still in "Other".
    showToast(t('toast.deleted', { name: categoryName(c.id, c.name) }), () => setState((s) => ({
      ...s,
      categories: [...s.categories.slice(0, index), c, ...s.categories.slice(index)],
      recurring: s.recurring.map((r) => (movedRecurring.has(r.id) && r.categoryId === 'other' ? { ...r, categoryId: c.id } : r)),
      months: Object.fromEntries(Object.entries(s.months).map(([k, m]) => [k, { ...m, oneOffs: m.oneOffs.map((e) => (movedOneOffs.has(e.id) && e.categoryId === 'other' ? { ...e, categoryId: c.id } : e)) }])),
    })))
  }
  const loadExample = async () => {
    if (!(await askConfirm(t('set.exampleConfirm'), { confirmLabel: t('confirm.replace'), danger: true }))) return
    replaceState({ ...sampleState(), language: state.language, userName: state.userName, onboarded: true })
    showToast(t('toast.exampleLoaded'))
  }

  const isIos = /iP(hone|ad|od)/.test(navigator.userAgent)
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
  const labelCls = 'mb-1 block text-sm font-medium text-ink/80'

  return (
    <div>
      <PageHeader title={t('set.heading')} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-12 lg:items-start lg:gap-6">
      <div className="min-w-0 space-y-4 lg:col-span-7 lg:space-y-6">
      <Card>
        <SectionTitle>{t('set.prefs')}</SectionTitle>
        {/* Paired fields first, then the two full-width choices, so no field sits alone in a row. */}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
          <Field label={t('set.name')} hint={t('set.nameHint')}>
            <Input value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} onBlur={() => setState((s) => ({ ...s, userName: nameDraft.trim() || undefined }))} autoComplete="given-name" />
          </Field>
          <Field label={t('set.currency')}>
            <Select value={state.currency} onChange={(e) => setState((s) => ({ ...s, currency: e.target.value }))}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label={t('set.defaultSalary')} hint={t('set.defaultSalaryHint')}>
            <AmountInput value={salaryDraft} onChange={setSalaryDraft} onBlur={() => setState((s) => ({ ...s, defaultSalary: parseAmount(salaryDraft) }))} />
          </Field>
          <Field label={t('set.goal')}>
            <Input type="number" min={0} max={100} inputMode="numeric" value={goalDraft} onChange={(e) => setGoalDraft(e.target.value)} onBlur={commitGoal} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
          </Field>
          <div className="sm:col-span-2">
            <span className={labelCls} id="language-label">{t('set.language')}</span>
            <div className="pt-1" aria-labelledby="language-label">
              <Segmented<Language> value={state.language} onChange={(language) => setState((s) => ({ ...s, language }))} options={[{ value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }]} />
            </div>
          </div>
          <div className="sm:col-span-2">
            <span className={labelCls} id="appearance-label">{t('set.appearance')}</span>
            {/* Each choice previews its dial face: Glacier by day, Lume by night, or both following the system. */}
            <div className="grid grid-cols-3 gap-2 pt-1" role="radiogroup" aria-labelledby="appearance-label">
              {([
                { value: 'system', label: t('set.auto'), face: 'linear-gradient(135deg, #eaf5f8 0 50%, #1a2b42 50% 100%)', hand: '#3a2016' },
                { value: 'light', label: t('set.light'), face: 'radial-gradient(circle at 50% 36%, #eaf5f8, #a9cbd6)', hand: '#3a2016' },
                { value: 'dark', label: t('set.dark'), face: 'radial-gradient(circle at 50% 36%, #1a2b42, #060d18)', hand: '#c3f57a' },
              ] as { value: Theme; label: string; face: string; hand: string }[]).map((o) => (
                <button key={o.value} type="button" role="radio" aria-checked={state.theme === o.value} onClick={() => setState((s) => ({ ...s, theme: o.value }))}
                  className={cx('flex flex-col items-center gap-2 rounded-2xl p-3 text-sm font-medium ring-1 transition-[box-shadow,background-color] duration-150', state.theme === o.value ? 'bg-surface ring-2 ring-deep-900 dark:ring-tide-300' : 'ring-hairline hover:bg-sunk')}>
                  <span className="relative size-12 rounded-full shadow-[inset_0_3px_8px_rgb(0_0_0/0.25)] ring-2 ring-mist-300" style={{ background: o.face }} aria-hidden>
                    <span className="absolute bottom-1/2 left-1/2 h-[42%] w-[3px] origin-bottom -translate-x-1/2 rotate-[64deg] rounded-full" style={{ background: o.hand }} />
                  </span>
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle sub={t('set.categoriesSub')} action={<Button variant="ghost" className="min-h-9 px-3" onClick={() => setEditingCat('new')}><Plus size={15} /> {t('common.new')}</Button>}>{t('set.categories')}</SectionTitle>
        <ul className="-my-1 grid grid-cols-[minmax(0,1fr)] xl:grid-cols-[repeat(2,minmax(0,1fr))] xl:gap-x-6">
          {state.categories.map((c, i) => (
            <li key={c.id} className={cx('border-b border-hairline', i === state.categories.length - 1 && 'border-b-0', i === state.categories.length - 2 && i % 2 === 0 && 'xl:border-b-0')}>
              <button className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors duration-150 hover:bg-sunk/60" onClick={() => setEditingCat(c)}>
                <CategoryDot icon={c.icon} color={c.color} size="sm" />
                <span className="min-w-0 flex-1 truncate font-medium">{categoryName(c.id, c.name)}</span>
                <span className="shrink-0 whitespace-nowrap text-xs text-muted">{c.budget ? t('set.budget', { amount: formatMoneyFit(c.budget, state.currency) }) : t('set.noBudget')}</span>
                <ChevronRight size={16} className="shrink-0 text-muted" />
              </button>
            </li>
          ))}
        </ul>
      </Card>
      </div>

      <div className="min-w-0 space-y-4 lg:col-span-5 lg:space-y-6">
      <Card>
        <SectionTitle>{t('set.backup')}</SectionTitle>
        <p className="mb-3 text-sm text-ink/80">{t('set.backupText')}</p>
        <div className="flex flex-wrap gap-2">
          <Button className="w-full sm:w-auto" onClick={exportJson}><Download size={16} /> {t('set.export')}</Button>
          <Button className="w-full sm:w-auto" variant="secondary" onClick={() => fileRef.current?.click()}><Upload size={16} /> {t('set.import')}</Button>
          <Button className="w-full sm:w-auto" variant="secondary" onClick={exportCsv}><FileSpreadsheet size={16} /> {t('set.csv')}</Button>
          <Button className="w-full sm:w-auto" variant="secondary" onClick={restoreIndexedDb} disabled={snapshotLoading}>
            {snapshotLoading ? t('set.indexedChecking') : t('set.indexedRestore')}
          </Button>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importJson(f); e.target.value = '' }} />
        </div>
        <p className="mt-3 text-xs text-muted">{indexedSnapshot ? t('set.indexedAvailable', { date: new Date(indexedSnapshot.savedAt).toLocaleString() }) : t('set.indexedUnavailable')}</p>
        {msg && <p className="mt-2 text-sm text-tide-700 dark:text-tide-300">{msg}</p>}
      </Card>

      <Card>
        <SectionTitle>{t('set.install')}</SectionTitle>
        {standalone ? (
          <p className="text-sm text-ink/80">{t('set.installed')}</p>
        ) : (
          <ol className="list-decimal space-y-2 pl-5 text-sm text-ink/80">
            {isIos ? <><li>{t('set.ios1')}</li><li>{t('set.ios2')}</li><li>{t('set.ios3')}</li></> : <><li>{t('set.android')}</li><li>{t('set.windows')}</li></>}
          </ol>
        )}
      </Card>

      <Card>
        <SectionTitle>{t('set.exampleReset')}</SectionTitle>
        <div className="flex flex-wrap gap-2">
          <Button className="w-full sm:w-auto" variant="secondary" onClick={() => void loadExample()}>{t('set.loadExample')}</Button>
          <Button className="w-full sm:w-auto" variant="danger" onClick={() => void reset()}><Trash2 size={16} /> {t('set.deleteAll')}</Button>
        </div>
      </Card>

      <p className="text-center text-xs text-muted md:hidden">{t('set.footer')}</p>
      </div>
      </div>

      <Modal open={editingCat !== null} title={editingCat === 'new' ? t('cat.new') : t('cat.edit')} onClose={() => setEditingCat(null)}>
        {editingCat && (
          <CategoryForm
            initial={editingCat === 'new' ? undefined : editingCat}
            onSave={saveCategory}
            onDelete={editingCat !== 'new' && editingCat.id !== 'other' ? () => void deleteCategory(editingCat) : undefined}
            onCancel={() => setEditingCat(null)}
          />
        )}
      </Modal>
    </div>
  )
}

function CategoryForm({ initial, onSave, onDelete, onCancel }: { initial?: Category; onSave: (c: Category) => void; onDelete?: () => void; onCancel: () => void }) {
  const t = useT()
  // A default category shows its translated name; editing it stores the user's own name from then on.
  const [name, setName] = useState(initial ? categoryName(initial.id, initial.name) : '')
  const [icon, setIcon] = useState(initial?.icon ?? '🏷️')
  const [color, setColor] = useState(initial?.color ?? CATEGORY_COLORS[8])
  const [budget, setBudget] = useState(initial?.budget ? String(initial.budget) : '')
  const [rollover, setRollover] = useState(initial?.rollover ?? false)
  const [essential, setEssential] = useState(initial?.essential ?? false)
  const valid = name.trim().length > 0
  const finalName = () => (initial && name.trim() === categoryName(initial.id, initial.name) ? initial.name : name.trim())
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (valid) onSave({ id: initial?.id ?? newId(), name: finalName(), icon, color, budget: parseAmount(budget) > 0 ? parseAmount(budget) : undefined, rollover: parseAmount(budget) > 0 && rollover ? true : undefined, essential: essential || undefined }) }} className="space-y-4">
      <div className="flex items-center gap-3">
        <CategoryDot icon={icon} color={color} size="lg" />
        <Field label={t('cat.name')}><Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus placeholder={t('cat.namePlaceholder')} /></Field>
      </div>
      <Field label={t('cat.icon')}>
        <div className="grid grid-cols-8 gap-1">
          {ICONS.map((i) => <button key={i} type="button" onClick={() => setIcon(i)} className={cx('rounded-lg py-1.5 text-xl', i === icon ? 'bg-tide-50 ring-2 ring-tide-500 dark:bg-tide-400/15' : 'hover:bg-sunk')} aria-label={t('cat.iconA', { icon: i })} aria-pressed={i === icon}>{i}</button>)}
        </div>
      </Field>
      <Field label={t('cat.colour')}>
        <div className="flex flex-wrap gap-2">
          {CATEGORY_COLORS.map((c) => <button key={c} type="button" onClick={() => setColor(c)} className={cx('size-8 rounded-full', c === color && 'ring-2 ring-deep-900 ring-offset-2 ring-offset-surface dark:ring-white')} style={{ background: c }} aria-label={t('cat.colourA', { colour: c })} aria-pressed={c === color} />)}
        </div>
      </Field>
      <Field label={t('cat.budget')} hint={t('cat.budgetHint')}><AmountInput value={budget} onChange={setBudget} /></Field>
      <label className="flex items-start gap-2 text-sm text-ink/80"><input type="checkbox" checked={rollover} onChange={(e) => setRollover(e.target.checked)} disabled={parseAmount(budget) <= 0} className="mt-0.5 size-4 accent-tide-600" /><span>{t('cat.rollover')}</span></label>
      <label className="flex items-start gap-2 text-sm text-ink/80"><input type="checkbox" checked={essential} onChange={(e) => setEssential(e.target.checked)} className="mt-0.5 size-4 accent-tide-600" /><span>{t('cat.essential')}</span></label>
      <div className="flex items-center justify-between gap-2 pt-2">
        {onDelete ? <IconButton label={t('cat.delete')} className="text-ebb-600" onClick={onDelete}><Trash2 size={18} /></IconButton> : <span />}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>{t('common.cancel')}</Button>
          <Button type="submit" disabled={!valid}>{initial ? t('common.save') : t('common.add')}</Button>
        </div>
      </div>
    </form>
  )
}
