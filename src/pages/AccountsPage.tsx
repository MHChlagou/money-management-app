import { useState, type ChangeEvent, type FormEvent } from 'react'
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Plus, Wallet } from 'lucide-react'
import { AmountInput, Button, Card, Empty, Field, PageHeader, Pill, Select } from '../components/ui'
import { accountBalance, accountOverview, appendLedgerTransaction, createTransfer, findDuplicateTransactions, LedgerError, reconcileAccount } from '../lib/ledger'
import { decodeStatement, parseStatementCsv, type StatementImportResult, type StatementIssueReason } from '../lib/statementImport'
import { formatMoney, parseAmount } from '../lib/format'
import { newId } from '../lib/id'
import { showToast } from '../lib/toast'
import { setState, useAppState } from '../lib/store'
import type { AccountType, LedgerTransaction } from '../lib/types'
import { categoryName, useT, type Key } from '../lib/i18n'

const today = () => { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` }

const ISSUE_LABELS: Record<StatementIssueReason, Key> = {
  'Invalid date': 'accounts.error.date', 'Missing description': 'accounts.error.description', 'Invalid or zero amount': 'accounts.error.amount',
}

/** A credit account is money owed: people type what they owe, the ledger stores it as a negative balance. */
const signedBalance = (type: AccountType, raw: string) => (type === 'credit' ? -Math.abs(parseAmount(raw)) : parseAmount(raw))

export function AccountsPage() {
  const state = useAppState()
  const t = useT()
  const [name, setName] = useState('')
  const [type, setType] = useState<AccountType>('bank')
  const [opening, setOpening] = useState('')
  const [selected, setSelected] = useState('')
  const [entryType, setEntryType] = useState<'income' | 'expense'>('expense')
  const [entryCategoryId, setEntryCategoryId] = useState('other')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [transferAmount, setTransferAmount] = useState('')
  const [transferDate, setTransferDate] = useState(today)
  const [statementBalance, setStatementBalance] = useState('')
  const [reconcileDate, setReconcileDate] = useState(today)
  const [statementPreview, setStatementPreview] = useState<{ accountId: string; result: StatementImportResult } | null>(null)
  const [error, setError] = useState('')

  const activeAccounts = state.accounts.filter((account) => !account.archived)
  const archivedAccounts = state.accounts.filter((account) => account.archived)
  const currentAccount = activeAccounts.find((account) => account.id === selected) ?? activeAccounts[0]
  const recent = [...state.ledger].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)).slice(0, 12)

  const errorText = (e: unknown) => (e instanceof LedgerError ? t(`accounts.error.${e.code}` as Key) : (e as Error).message)

  const addAccount = (event: FormEvent) => {
    event.preventDefault()
    const label = name.trim()
    if (!label) return setError(t('accounts.nameRequired'))
    const openingBalance = signedBalance(type, opening)
    const account = { id: newId(), name: label, type, openingBalance, createdAt: new Date().toISOString() }
    setState((s) => ({ ...s, accounts: [...s.accounts, account] }))
    setSelected(account.id)
    setName('')
    setOpening('')
    setError('')
    showToast(t('accounts.created', { name: label }))
  }

  const addEntry = (event: React.FormEvent) => {
    event.preventDefault()
    if (!currentAccount) return setError(t('accounts.createFirst'))
    try {
      const rawAmount = parseAmount(amount)
      const transaction: LedgerTransaction = {
        id: newId(), accountId: currentAccount.id, date, amount: entryType === 'expense' ? -Math.abs(rawAmount) : Math.abs(rawAmount),
        type: entryType, description: description.trim(), categoryId: entryCategoryId, createdAt: new Date().toISOString(),
      }
      const ledger = appendLedgerTransaction(state.accounts, state.ledger, transaction, state.currency)
      setState((s) => ({ ...s, ledger }))
      setDescription('')
      setAmount('')
      setError('')
      showToast(t('accounts.entrySaved'))
    } catch (e) { setError(errorText(e)) }
  }

  const previewStatement = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    if (!currentAccount) { setError(t('accounts.createFirst')); return }
    try {
      const result = parseStatementCsv(decodeStatement(await file.arrayBuffer()), currentAccount.id, state.ledger, { currency: state.currency })
      setStatementPreview({ accountId: currentAccount.id, result })
      setError('')
    } catch (e) { setStatementPreview(null); setError(errorText(e)) }
    event.target.value = ''
  }

  const importStatement = () => {
    if (!statementPreview) return
    try {
      // Compare the whole file again: the ledger may have changed since the preview.
      const rows = [...statementPreview.result.duplicates, ...statementPreview.result.transactions]
      const duplicateIds = new Set(findDuplicateTransactions(state.ledger, rows, state.currency).map((entry) => entry.id))
      const unique = rows.filter((entry) => !duplicateIds.has(entry.id))
      const ledger = unique.reduce((current, entry) => appendLedgerTransaction(state.accounts, current, entry, state.currency), state.ledger)
      if (unique.length) setState((s) => ({ ...s, ledger }))
      setStatementPreview(null)
      setError('')
      showToast(t('accounts.imported', { n: unique.length }))
    } catch (e) { setError(errorText(e)) }
  }

  const reconcile = (event: FormEvent) => {
    event.preventDefault()
    if (!currentAccount) return setError(t('accounts.createFirst'))
    try {
      const result = reconcileAccount(state.accounts, state.ledger, {
        accountId: currentAccount.id, statementBalance: signedBalance(currentAccount.type, statementBalance), date: reconcileDate,
        createdAt: new Date().toISOString(), transactionId: newId(),
      }, state.currency)
      if (result.adjusted) setState((s) => ({ ...s, ledger: result.ledger }))
      setStatementBalance('')
      setError('')
      showToast(result.adjusted ? t('accounts.reconciled', { amount: formatMoney(result.difference, state.currency) }) : t('accounts.alreadyReconciled'))
    } catch (e) { setError(errorText(e)) }
  }

  const moveMoney = (event: React.FormEvent) => {
    event.preventDefault()
    try {
      const ledger = createTransfer(state.accounts, state.ledger, {
        fromAccountId: from, toAccountId: to, amount: parseAmount(transferAmount), date: transferDate,
        createdAt: new Date().toISOString(), transferId: newId(), outgoingId: newId(), incomingId: newId(),
      }, state.currency)
      setState((s) => ({ ...s, ledger }))
      setTransferAmount('')
      setError('')
      showToast(t('accounts.transferSaved'))
    } catch (e) { setError(errorText(e)) }
  }

  const restore = (id: string) => setState((s) => ({ ...s, accounts: s.accounts.map((account) => account.id === id ? { ...account, archived: false } : account) }))

  const archive = (id: string) => {
    setState((s) => ({ ...s, accounts: s.accounts.map((account) => account.id === id ? { ...account, archived: true } : account) }))
    setError('')
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t('accounts.title')} sub={t('accounts.subtitle')} />
      <div className="grid gap-3 sm:grid-cols-3">
        {(() => {
          const overview = accountOverview(state.accounts, state.ledger, state.currency)
          return <>
            <Card><p className="text-xs font-medium text-muted">{t('accounts.assets')}</p><p className="mt-1 font-display text-xl font-semibold tabular-nums">{formatMoney(overview.assets, state.currency)}</p></Card>
            <Card><p className="text-xs font-medium text-muted">{t('accounts.liabilities')}</p><p className="mt-1 font-display text-xl font-semibold tabular-nums">{formatMoney(overview.liabilities, state.currency)}</p></Card>
            <Card><p className="text-xs font-medium text-muted">{t('accounts.netWorth')}</p><p className="mt-1 font-display text-xl font-semibold tabular-nums">{formatMoney(overview.netWorth, state.currency)}</p></Card>
          </>
        })()}
      </div>
      <section>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">{t('accounts.yourAccounts')}</h2>
          <Pill>{t('accounts.count', { n: activeAccounts.length })}</Pill>
        </div>
        {activeAccounts.length === 0 ? <Empty>{t('accounts.empty')}</Empty> : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {activeAccounts.map((account) => (
              <Card key={account.id} className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sunk"><Wallet size={19} /></span>
                    <div className="min-w-0"><p className="truncate font-semibold">{account.name}</p><p className="text-xs text-muted">{t(`accounts.type.${account.type}` as Key)}</p></div>
                  </div>
                  <button className="shrink-0 text-xs text-muted underline underline-offset-4" onClick={() => archive(account.id)}>{t('accounts.archive')}</button>
                </div>
                <p className="font-display text-2xl font-semibold tabular-nums">{formatMoney(accountBalance(account, state.ledger, state.currency), state.currency)}</p>
                <button className="text-left text-xs font-medium text-tide-700 underline underline-offset-4 dark:text-tide-300" onClick={() => setSelected(account.id)}>{t('accounts.useForEntry')}</button>
              </Card>
            ))}
          </div>
        )}
      </section>

      {archivedAccounts.length > 0 && (
        <section>
          <h2 className="mb-3 font-display text-lg font-semibold">{t('accounts.archived')}</h2>
          <Card className="divide-y divide-hairline !p-0">
            {archivedAccounts.map((account) => <div key={account.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0"><p className="truncate text-sm font-medium">{account.name}</p><p className="text-xs text-muted">{formatMoney(accountBalance(account, state.ledger, state.currency), state.currency)}</p></div>
              <button className="text-xs font-medium text-tide-700 underline underline-offset-4 dark:text-tide-300" onClick={() => restore(account.id)}>{t('accounts.restore')}</button>
            </div>)}
          </Card>
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-4 font-display text-lg font-semibold">{t('accounts.addAccount')}</h2>
          <form onSubmit={addAccount} className="space-y-3">
            <Field label={t('accounts.name')}><input className="w-full min-h-11 rounded-xl border border-hairline bg-surface px-3 text-base text-ink outline-none focus:border-tide-500 dark:bg-night" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('accounts.nameHint')} required /></Field>
            <Field label={t('accounts.accountType')}><Select value={type} onChange={(e) => setType(e.target.value as AccountType)}><option value="bank">{t('accounts.type.bank')}</option><option value="cash">{t('accounts.type.cash')}</option><option value="savings">{t('accounts.type.savings')}</option><option value="credit">{t('accounts.type.credit')}</option></Select></Field>
            <Field label={t(type === 'credit' ? 'accounts.amountOwed' : 'accounts.openingBalance')}><AmountInput signed={type !== 'credit'} value={opening} onChange={setOpening} /></Field>
            <Button type="submit"><Plus size={16} />{t('accounts.create')}</Button>
          </form>
        </Card>

        <Card>
          <h2 className="mb-4 font-display text-lg font-semibold">{t('accounts.addMovement')}</h2>
          {activeAccounts.length === 0 ? <p className="text-sm text-muted">{t('accounts.createFirst')}</p> : (
            <form onSubmit={addEntry} className="space-y-3">
              <Field label={t('accounts.account')}><Select value={currentAccount?.id ?? ''} onChange={(e) => setSelected(e.target.value)}>{activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</Select></Field>
              <Field label={t('accounts.movementType')}><Select value={entryType} onChange={(e) => setEntryType(e.target.value as 'income' | 'expense')}><option value="expense">{t('accounts.expense')}</option><option value="income">{t('accounts.income')}</option></Select></Field>
              <Field label={t('accounts.category')}><Select value={entryCategoryId} onChange={(e) => setEntryCategoryId(e.target.value)}>{state.categories.map((category) => <option key={category.id} value={category.id}>{category.icon} {categoryName(category.id, category.name)}</option>)}</Select></Field>
              <Field label={t('accounts.description')}><input className="w-full min-h-11 rounded-xl border border-hairline bg-surface px-3 text-base text-ink outline-none focus:border-tide-500 dark:bg-night" value={description} onChange={(e) => setDescription(e.target.value)} required /></Field>
              <div className="grid grid-cols-2 gap-3"><Field label={t('accounts.amount')}><AmountInput value={amount} onChange={setAmount} required /></Field><Field label={t('accounts.date')}><input type="date" className="w-full min-h-11 rounded-xl border border-hairline bg-surface px-3 text-sm text-ink dark:bg-night" value={date} onChange={(e) => setDate(e.target.value)} required /></Field></div>
              <Button type="submit">{t('accounts.saveMovement')}</Button>
            </form>
          )}
        </Card>
      </div>

      {activeAccounts.length > 0 && (
        <Card>
          <h2 className="mb-2 font-display text-lg font-semibold">{t('accounts.importStatement')}</h2>
          <p className="mb-4 text-sm text-muted">{t('accounts.importHint', { name: (statementPreview ? state.accounts.find((account) => account.id === statementPreview.accountId) : currentAccount)?.name ?? '' })}</p>
          <Field label={t('accounts.selectCsv')}><input type="file" accept=".csv,text/csv" onChange={previewStatement} className="block w-full text-sm text-muted file:mr-3 file:rounded-full file:border-0 file:bg-sunk file:px-4 file:py-2 file:text-sm file:font-semibold file:text-ink" /></Field>
          {statementPreview && (
            <div className="mt-4 space-y-3 rounded-xl bg-sunk p-3">
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <span>{t('accounts.importValid', { n: statementPreview.result.transactions.length })}</span>
                <span>{t('accounts.importDuplicates', { n: statementPreview.result.duplicates.length })}</span>
                <span>{t('accounts.importInvalid', { n: statementPreview.result.invalid.length })}</span>
              </div>
              {statementPreview.result.invalid.length > 0 && <ul className="space-y-1 text-xs text-ebb-700 dark:text-ebb-300">{statementPreview.result.invalid.slice(0, 5).map((issue) => <li key={issue.row}>{t('accounts.rowError', { row: issue.row, reason: t(ISSUE_LABELS[issue.reason]) })}</li>)}</ul>}
              <Button type="button" onClick={importStatement} disabled={statementPreview.result.transactions.length === 0}>{t('accounts.importAction')}</Button>
            </div>
          )}
        </Card>
      )}

      {activeAccounts.length > 0 && (
        <Card>
          <h2 className="mb-2 font-display text-lg font-semibold">{t('accounts.reconcile')}</h2>
          <p className="mb-4 text-sm text-muted">{t('accounts.reconcileHint')}</p>
          <form onSubmit={reconcile} className="grid gap-3 sm:grid-cols-3 sm:items-end">
            <Field label={t('accounts.account')}><Select value={currentAccount?.id ?? ''} onChange={(e) => setSelected(e.target.value)}>{activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</Select></Field>
            <Field label={t(currentAccount?.type === 'credit' ? 'accounts.amountOwed' : 'accounts.statementBalance')}><AmountInput signed={currentAccount?.type !== 'credit'} value={statementBalance} onChange={setStatementBalance} required /></Field>
            <Field label={t('accounts.date')}><input type="date" className="w-full min-h-11 rounded-xl border border-hairline bg-surface px-3 text-sm text-ink dark:bg-night" value={reconcileDate} onChange={(e) => setReconcileDate(e.target.value)} required /></Field>
            <div className="sm:col-span-3"><Button type="submit">{t('accounts.reconcileAction')}</Button></div>
          </form>
        </Card>
      )}

      {activeAccounts.length > 1 && (
        <Card>
          <h2 className="mb-4 flex items-center gap-2 font-display text-lg font-semibold"><ArrowLeftRight size={19} />{t('accounts.transfer')}</h2>
          <form onSubmit={moveMoney} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
            <Field label={t('accounts.from')}><Select value={from} onChange={(e) => setFrom(e.target.value)} required><option value="">{t('accounts.choose')}</option>{activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</Select></Field>
            <Field label={t('accounts.to')}><Select value={to} onChange={(e) => setTo(e.target.value)} required><option value="">{t('accounts.choose')}</option>{activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</Select></Field>
            <Field label={t('accounts.amount')}><AmountInput value={transferAmount} onChange={setTransferAmount} required /></Field>
            <Field label={t('accounts.date')}><input type="date" className="w-full min-h-11 rounded-xl border border-hairline bg-surface px-3 text-sm text-ink dark:bg-night" value={transferDate} onChange={(e) => setTransferDate(e.target.value)} required /></Field>
            <div className="sm:col-span-2 lg:col-span-4"><Button type="submit"><ArrowLeftRight size={16} />{t('accounts.postTransfer')}</Button></div>
          </form>
          <p className="mt-3 text-xs text-muted">{t('accounts.transferHint')}</p>
        </Card>
      )}

      {error && <p role="alert" className="rounded-xl border border-ebb-500/30 bg-ebb-50 px-3 py-2 text-sm text-ebb-800 dark:bg-ebb-400/10 dark:text-ebb-200">{error}</p>}

      <section>
        <h2 className="mb-3 font-display text-lg font-semibold">{t('accounts.recent')}</h2>
        {recent.length === 0 ? <Empty>{t('accounts.noMovements')}</Empty> : (
          <Card className="divide-y divide-hairline !p-0">
            {recent.map((entry) => {
              const account = state.accounts.find((item) => item.id === entry.accountId)
              const positive = entry.amount > 0
              return <div key={entry.id} className="flex items-center gap-3 px-4 py-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sunk">{entry.type === 'income' ? <ArrowDownLeft size={17} /> : entry.type === 'expense' ? <ArrowUpRight size={17} /> : <ArrowLeftRight size={17} />}</span>
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{entry.description}</p><p className="text-xs text-muted">{entry.date} · {account?.name ?? t('accounts.unknownAccount')}{entry.categoryId ? ` · ${categoryName(entry.categoryId, state.categories.find((category) => category.id === entry.categoryId)?.name ?? t('accounts.category'))}` : ''}</p></div>
                <p className={`shrink-0 text-sm font-semibold tabular-nums ${positive ? 'text-tide-700 dark:text-tide-300' : 'text-ink'}`}>{positive ? '+' : ''}{formatMoney(entry.amount, state.currency)}</p>
              </div>
            })}
          </Card>
        )}
      </section>
      <p className="text-xs text-muted">{t('accounts.ledgerNote')}</p>
    </div>
  )
}
