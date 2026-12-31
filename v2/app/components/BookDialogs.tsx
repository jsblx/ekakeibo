import { useState } from 'react'
import type { CategoryDetails } from '../data/books-types.ts'
import { CURRENCIES, readAmount, WRONG_AMOUNT } from '../data/money.ts'
import { useAccounts } from '../data/queries.ts'
import type { AccountDetails } from '../data/sharing-types.ts'
import type { BudgetLine, Kind, Period } from '../data/types.ts'
import { SelectField, ToggleField } from './Controls.tsx'
import { CategoryField, Pair, RecordDialog, TextField } from './Fields.tsx'


export function CurrencyOptions() {
  return CURRENCIES.map((code) => <option key={code}>{code}</option>)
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
        if (!budget && !categoryId) return 'Choose a category.'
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
        <ToggleField
          label="Type"
          value={period}
          onChange={setPeriod}
          options={[
            ['monthly', 'Monthly'],
            ['yearly', 'Yearly'],
          ]}
        />
        <TextField
          label={`${currency} for a ${period === 'yearly' ? 'year' : 'month'}`}
          amount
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
      <ToggleField
        label="Type"
        value={kind}
        onChange={setKind}
        options={[
          ['spending', 'Spending'],
          ['income', 'Income'],
        ]}
      />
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
        amount
        required={false}
        value={opening}
        onChange={setOpening}
      />
    </RecordDialog>
  )
}
