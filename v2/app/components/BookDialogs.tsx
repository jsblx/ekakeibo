import { useState } from 'react'
import { Link } from 'react-router'
import type { CategoryDetails } from '../data/books-types.ts'
import { formatDay, today } from '../data/dates.ts'
import { absolute, CURRENCIES, formatMoney, negate, readAmount, signOf } from '../data/money.ts'
import { useAccounts } from '../data/queries.ts'
import type { AccountDetails } from '../data/sharing-types.ts'
import { useChange } from '../data/sharing.ts'
import type { BudgetLine, Kind, Period, Transaction } from '../data/types.ts'
import { SelectField } from './Controls.tsx'
import controls from './Controls.module.css'
import { Dialog } from './Dialog.tsx'
import { CategoryField, Pair, RecordDialog, TextField } from './Fields.tsx'
import form from './NoteDialogs.module.css'
import { PairDialog } from './PairDialog.tsx'
import { SplitDialog } from './SplitDialog.tsx'
import styles from './TransferDialogs.module.css'

export const WRONG_AMOUNT = 'Write the amount as a number, like 12.50.'

export function CurrencyOptions() {
  return CURRENCIES.map((code) => <option key={code}>{code}</option>)
}

/** Everything about a transaction on an own account, or only the category on somebody else's. */
export type TransactionStart = 'edit' | 'split' | 'pair' | 'delete'

export function TransactionDialog({
  transaction,
  accountId: startAccount = '',
  start = 'edit',
  onClose,
}: {
  transaction?: Transaction
  accountId?: string
  /** What it opens with, as chosen from the menu of a row. */
  start?: TransactionStart
  onClose: () => void
}) {
  const accounts = useAccounts()
  const mine = accounts.data?.filter((account) => account.isMine) ?? []
  const [chosenAccount, setAccountId] = useState(transaction?.accountId ?? startAccount)
  // Until one is chosen, the first. The accounts may still be on their way when this opens.
  const account = mine.find(({ id }) => id === chosenAccount) ?? mine[0]
  const [date, setDate] = useState(() => transaction?.date ?? today())
  const [description, setDescription] = useState(transaction?.description ?? '')
  const [categoryId, setCategoryId] = useState(transaction?.categoryId ?? '')
  const [direction, setDirection] = useState<'in' | 'out' | null>(
    transaction ? (signOf(transaction.money.amount) > 0 ? 'in' : 'out') : null,
  )
  const [kind, setKind] = useState<Kind>('spending')
  const [amount, setAmount] = useState(transaction ? absolute(transaction.money.amount) : '')
  // Until the person says which way the money went, the category does.
  const goesOut = (direction ?? (kind === 'income' ? 'in' : 'out')) === 'out'
  const [step, setStep] = useState<'edit' | 'split' | 'pair'>(start === 'delete' ? 'edit' : start)
  const endTransfer = useChange()
  // Going on to split or pair would lose what was typed here and not saved.
  const isChanged =
    transaction !== undefined &&
    (date !== transaction.date ||
      description !== transaction.description ||
      categoryId !== (transaction.categoryId ?? '') ||
      (account !== undefined && account.id !== transaction.accountId) ||
      amount !== absolute(transaction.money.amount) ||
      (direction === 'in') !== signOf(transaction.money.amount) > 0)

  if (transaction && !transaction.isMine) {
    const ownerId = accounts.data?.find(({ id }) => id === transaction.accountId)?.ownerId
    return (
      <RecordDialog
        title="Set category"
        action="Save"
        read={() => ({
          method: 'PUT',
          path: `transactions/${transaction.id}/category`,
          body: { categoryId: categoryId || null },
        })}
        onClose={onClose}
      >
        <p>
          <strong>{transaction.description}</strong>
          <br />
          {formatDay(transaction.date)} · {formatMoney(transaction.money, { signed: true })} · {transaction.accountName}
        </p>
        {transaction.transfer && (
          <p>This is a transfer between accounts, so it is in no sum of spending or income, whatever its category.</p>
        )}
        {/* Never one's own list instead: those categories do not fit here. */}
        <CategoryField ownerId={ownerId ?? 'unknown'} value={categoryId} onChange={setCategoryId} />
      </RecordDialog>
    )
  }

  // Its parts are changed together, so that they still add up to the same.
  if (transaction && (transaction.splitId || step === 'split')) {
    return <SplitDialog id={transaction.id} onClose={onClose} />
  }
  if (transaction && step === 'pair') return <PairDialog transaction={transaction} onClose={onClose} />

  const other = transaction?.transfer?.other

  if (accounts.data && !account) {
    return (
      <Dialog title="Add transaction" onClose={onClose}>
        <div className={form.form}>
          <p>A transaction belongs to an account, and you have none yet.</p>
          <div className={form.actions}>
            <button type="button" className={controls.quietButton} onClick={onClose}>
              Cancel
            </button>
            <Link to="/sharing" className={`${controls.button} ${form.link}`}>
              Go to accounts
            </Link>
          </div>
        </div>
      </Dialog>
    )
  }

  return (
    <RecordDialog
      title={transaction ? 'Edit transaction' : 'Add transaction'}
      action="Save"
      read={() => {
        if (!account) return 'Your accounts could not be loaded. Try again in a moment.'
        const typed = readAmount(amount, account.currency)
        if (typed === null) return WRONG_AMOUNT
        return {
          method: transaction ? 'PATCH' : 'POST',
          path: transaction ? `transactions/${transaction.id}` : 'transactions',
          body: {
            accountId: account.id,
            categoryId: categoryId || null,
            date,
            description,
            amount: goesOut ? negate(typed) : typed,
          },
        }
      }}
      remove={
        transaction && {
          title: 'Delete transaction?',
          text: `${transaction.description}, ${formatDay(transaction.date)}, ${formatMoney(transaction.money, { signed: true })}. ${transaction.transfer ? 'The other side of the transfer stays, and counts as spending or income again. ' : ''}This cannot be undone.`,
          change: { method: 'DELETE', path: `transactions/${transaction.id}` },
        }
      }
      startRemoving={start === 'delete'}
      onClose={onClose}
    >
      <TextField label="Date" type="date" value={date} onChange={setDate} />
      <TextField label="Description" maxLength={200} value={description} onChange={setDescription} />
      <SelectField label="Account" value={account?.id ?? ''} onChange={setAccountId}>
        {mine.map(({ id, name, currency }) => (
          <option key={id} value={id}>
            {name} ({currency})
          </option>
        ))}
      </SelectField>
      {!transaction?.transfer && (
        <CategoryField
          value={categoryId}
          onChange={(id, category) => {
            setCategoryId(id)
            if (category) setKind(category.kind)
          }}
        />
      )}
      <Pair>
        <SelectField
          label="Direction"
          value={goesOut ? 'out' : 'in'}
          onChange={(value) => setDirection(value === 'in' ? 'in' : 'out')}
        >
          <option value="out">Money out</option>
          <option value="in">Money in</option>
        </SelectField>
        <TextField
          label={account ? `Amount in ${account.currency}` : 'Amount'}
          decimal
          value={amount}
          onChange={setAmount}
        />
      </Pair>
      {transaction?.transfer && (
        <>
          <p className={styles.note}>
            {other
              ? `A transfer with ${other.accountName}: ${formatMoney(other.money, { signed: true })} on ${formatDay(other.date)}.`
              : 'A transfer.'}{' '}
            It counts neither as spending nor as income. Changing the amount or the account ends the transfer.
          </p>
          {endTransfer.error && (
            <p className={controls.error} role="alert">
              {endTransfer.error.message}
            </p>
          )}
        </>
      )}
      {/* Nothing to split up or to move in an amount of zero. */}
      {transaction && signOf(transaction.money.amount) !== 0 && (
        <div className={styles.buttons}>
          <button type="button" className={controls.quietButton} disabled={isChanged} onClick={() => setStep('split')}>
            Split into parts…
          </button>
          {transaction.transfer ? (
            <button
              type="button"
              className={controls.quietButton}
              disabled={isChanged || endTransfer.isPending}
              onClick={() =>
                endTransfer.mutate(
                  { method: 'DELETE', path: `transactions/${transaction.id}/transfer` },
                  { onSuccess: onClose },
                )
              }
            >
              End transfer
            </button>
          ) : (
            <button type="button" className={controls.quietButton} disabled={isChanged} onClick={() => setStep('pair')}>
              Pair as transfer…
            </button>
          )}
        </div>
      )}
      {isChanged && <p className={styles.note}>Save or cancel your changes to split or pair.</p>}
    </RecordDialog>
  )
}

export function BudgetDialog({
  budget,
  startRemoving,
  onClose,
}: {
  budget?: BudgetLine
  startRemoving?: boolean
  onClose: () => void
}) {
  const accounts = useAccounts()
  const [categoryId, setCategoryId] = useState('')
  const [chosenCurrency, setCurrency] = useState(budget?.currency)
  const currency = chosenCurrency ?? accounts.data?.find((account) => account.isMine)?.currency ?? CURRENCIES[0]!
  const [period, setPeriod] = useState<Period>(budget?.period ?? 'monthly')
  const [amount, setAmount] = useState(budget?.budget ?? '')

  return (
    <RecordDialog
      title={budget ? `Budget for ${budget.item}` : 'Add budget'}
      action="Save"
      read={() => {
        const typed = readAmount(amount, currency)
        if (typed === null) return WRONG_AMOUNT
        return budget
          ? { method: 'PATCH', path: `budgets/${budget.id}`, body: { amount: typed, period } }
          : { method: 'POST', path: 'budgets', body: { categoryId, currency, amount: typed, period } }
      }}
      remove={
        budget && {
          title: 'Delete budget?',
          text: `The budget for ${budget.item} in ${budget.currency} is deleted. The category and its transactions stay.`,
          change: { method: 'DELETE', path: `budgets/${budget.id}` },
        }
      }
      startRemoving={startRemoving}
      onClose={onClose}
    >
      {!budget && (
        <>
          <CategoryField required value={categoryId} onChange={setCategoryId} />
          <SelectField label="Currency (cannot be changed later)" value={currency} onChange={setCurrency}>
            <CurrencyOptions />
          </SelectField>
        </>
      )}
      <Pair>
        <SelectField label="Type" value={period} onChange={(value) => setPeriod(value === 'yearly' ? 'yearly' : 'monthly')}>
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
        </SelectField>
        <TextField
          label={`${currency} for a ${period === 'yearly' ? 'year' : 'month'}`}
          decimal
          value={amount}
          onChange={setAmount}
        />
      </Pair>
    </RecordDialog>
  )
}

export function CategoryDialog({
  category,
  startRemoving,
  onClose,
}: {
  category?: CategoryDetails
  startRemoving?: boolean
  onClose: () => void
}) {
  const [item, setItem] = useState(category?.item ?? '')
  const [group, setGroup] = useState(category?.category ?? '')
  const [kind, setKind] = useState<Kind>(category?.kind ?? 'spending')
  // Follows the name until somebody writes another one.
  const [ownCode, setOwnCode] = useState<string | null>(category?.code ?? null)
  const code = ownCode ?? (item.trim() && `${kind === 'income' ? 'Inflow' : 'Outflow'}:${item.trim()}`.slice(0, 80))
  const uses = category?.uses ?? 0

  return (
    <RecordDialog
      title={category ? 'Edit category' : 'Add category'}
      action="Save"
      read={() => ({
        method: category ? 'PATCH' : 'POST',
        path: category ? `categories/${category.id}` : 'categories',
        body: { code: code.trim(), item, category: group, kind },
      })}
      remove={
        category && {
          title: 'Delete category?',
          text: `${category.item} is deleted, with its budgets. ${uses.toLocaleString('en-CA')} ${uses === 1 ? 'transaction is' : 'transactions are'} then without a category. This cannot be undone.`,
          change: { method: 'DELETE', path: `categories/${category.id}` },
        }
      }
      startRemoving={startRemoving}
      onClose={onClose}
    >
      <TextField label="Item, like Groceries" maxLength={80} value={item} onChange={setItem} />
      <TextField label="Category it belongs to, like Food" maxLength={80} value={group} onChange={setGroup} />
      <SelectField label="Type" value={kind} onChange={(value) => setKind(value === 'income' ? 'income' : 'spending')}>
        <option value="spending">Spending</option>
        <option value="income">Income</option>
      </SelectField>
      <TextField label="Code" maxLength={80} value={code} onChange={setOwnCode} />
    </RecordDialog>
  )
}

export function AccountDialog({ account, onClose }: { account?: AccountDetails; onClose: () => void }) {
  const [name, setName] = useState(account?.name ?? '')
  const [currency, setCurrency] = useState(account?.currency ?? CURRENCIES[0]!)
  const [opening, setOpening] = useState(account?.openingBalance ?? '')
  return (
    <RecordDialog
      title={account ? 'Edit account' : 'Add account'}
      action={account ? 'Save' : 'Add account'}
      read={() => {
        const openingBalance = readAmount(opening || '0', currency, { signed: true })
        if (openingBalance === null) return WRONG_AMOUNT
        return {
          method: account ? 'PATCH' : 'POST',
          path: account ? `accounts/${account.id}` : 'accounts',
          body: { name, openingBalance, ...(account ? {} : { currency }) },
        }
      }}
      onClose={onClose}
    >
      <TextField label="Name" maxLength={80} value={name} onChange={setName} />
      {!account && (
        <SelectField label="Currency (cannot be changed later)" value={currency} onChange={setCurrency}>
          <CurrencyOptions />
        </SelectField>
      )}
      <TextField
        label={`Balance before the first transaction, in ${currency}. Below zero for a debt.`}
        // Text and not only digits: some phones have no minus among the digits.
        required={false}
        value={opening}
        onChange={setOpening}
      />
    </RecordDialog>
  )
}
