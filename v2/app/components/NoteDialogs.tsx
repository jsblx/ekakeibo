import { useState, type FormEvent } from 'react'
import { formatDay, today } from '../data/dates.ts'
import { CURRENCIES, formatMoney, negate, readAmount } from '../data/money.ts'
import { useAccounts, useAddNote, useDeleteNote, useSavesBooks } from '../data/queries.ts'
import type { Note } from '../data/types.ts'
import controls from './Controls.module.css'
import { Dialog } from './Dialog.tsx'
import { CategoryField } from './Fields.tsx'
import styles from './NoteDialogs.module.css'

export function AddNoteDialog({ onClose }: { onClose: () => void }) {
  const accounts = useAccounts()
  const savesBooks = useSavesBooks()
  const add = useAddNote()
  const [date, setDate] = useState(() => today())
  const [description, setDescription] = useState('')
  const [direction, setDirection] = useState<'out' | 'in'>('out')
  const [amount, setAmount] = useState('')
  const [chosenCurrency, setCurrency] = useState(CURRENCIES[0]!)
  const [accountId, setAccountId] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [amountProblem, setAmountProblem] = useState('')

  // A note on an account is in the currency of the account, with the categories of its owner.
  const account = accounts.data?.find(({ id }) => id === accountId)
  const currency = account?.currency ?? chosenCurrency

  const close = () => {
    if (!add.isPending) onClose()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const typed = readAmount(amount, currency)
    if (typed === null) {
      setAmountProblem('Write the amount as a number, like 12.50.')
      return
    }
    setAmountProblem('')
    add.mutate(
      {
        date,
        description,
        categoryId: categoryId || null,
        accountId: account?.id ?? null,
        money: { amount: direction === 'out' ? negate(typed) : typed, currency },
      },
      { onSuccess: onClose },
    )
  }

  const problem = amountProblem || add.error?.message

  return (
    <Dialog title="Add note" onClose={close}>
      <form className={styles.form} onSubmit={submit}>
        <label className={controls.field}>
          Date
          <input className={controls.input} type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className={controls.field}>
          Description
          <input
            className={controls.input}
            required
            maxLength={200}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {savesBooks && (
          <label className={controls.field}>
            On an account (then everybody sees the note who sees the account)
            <select
              className={controls.input}
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value)
                // Another account can have other categories.
                setCategoryId('')
              }}
            >
              <option value="">None, only for me</option>
              {accounts.data?.map(({ id, name, currency: of }) => (
                <option key={id} value={id}>
                  {name} ({of})
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={controls.field}>
          Direction
          <select
            className={controls.input}
            value={direction}
            onChange={(e) => setDirection(e.target.value === 'in' ? 'in' : 'out')}
          >
            <option value="out">Money out</option>
            <option value="in">Money in</option>
          </select>
        </label>
        <div className={styles.pair}>
          <label className={controls.field}>
            Amount
            <input
              className={controls.input}
              inputMode="decimal"
              required
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value)
                setAmountProblem('')
              }}
            />
          </label>
          <label className={controls.field}>
            Currency
            <select
              className={controls.input}
              value={currency}
              disabled={account !== undefined}
              onChange={(e) => {
                setCurrency(e.target.value)
                setAmountProblem('')
              }}
            >
              {CURRENCIES.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </label>
        </div>
        <CategoryField ownerId={account?.ownerId} value={categoryId} onChange={setCategoryId} />
        {problem && (
          <p className={controls.error} role="alert">
            {problem}
          </p>
        )}
        <div className={styles.actions}>
          <button type="button" className={controls.quietButton} onClick={close} disabled={add.isPending}>
            Cancel
          </button>
          <button type="submit" className={controls.button} disabled={add.isPending}>
            Save note
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export function DeleteNoteDialog({ note, onClose }: { note: Note; onClose: () => void }) {
  const remove = useDeleteNote()
  const close = () => {
    if (!remove.isPending) onClose()
  }

  return (
    <Dialog title="Delete note?" onClose={close}>
      <div className={styles.form}>
        <p>
          <strong>{note.description}</strong>
          <br />
          {formatDay(note.date)} · {formatMoney(note.money, { signed: true })}
        </p>
        {remove.error && (
          <p className={controls.error} role="alert">
            {remove.error.message}
          </p>
        )}
        <div className={styles.actions}>
          <button type="button" className={controls.quietButton} onClick={close} disabled={remove.isPending}>
            Cancel
          </button>
          <button
            type="button"
            className={controls.dangerButton}
            disabled={remove.isPending}
            onClick={() => remove.mutate(note.id, { onSuccess: onClose })}
          >
            Delete
          </button>
        </div>
      </div>
    </Dialog>
  )
}
