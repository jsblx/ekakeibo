import { useState, type FormEvent } from 'react'
import { formatDay, today } from '../data/dates.ts'
import { CURRENCIES, decimalsOf, formatMoney, isAmount, negate } from '../data/money.ts'
import { useAddNote, useDeleteNote, useItems } from '../data/queries.ts'
import type { Note } from '../data/types.ts'
import controls from './Controls.module.css'
import { Dialog } from './Dialog.tsx'
import styles from './NoteDialogs.module.css'

export function AddNoteDialog({ onClose }: { onClose: () => void }) {
  const items = useItems()
  const add = useAddNote()
  const [date, setDate] = useState(() => today())
  const [description, setDescription] = useState('')
  const [direction, setDirection] = useState<'out' | 'in'>('out')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState(CURRENCIES[0]!)
  const [item, setItem] = useState('')
  const [amountProblem, setAmountProblem] = useState('')

  const close = () => {
    if (!add.isPending) onClose()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    // Phones in some languages type a comma for the decimal point.
    const typed = amount.trim().replace(',', '.')
    const decimals = decimalsOf(currency)
    if (!isAmount(typed) || typed.startsWith('-') || (typed.split('.')[1]?.length ?? 0) > decimals) {
      setAmountProblem('Write the amount as a number, like 12.50.')
      return
    }
    setAmountProblem('')
    add.mutate(
      { date, description, item, money: { amount: direction === 'out' ? negate(typed) : typed, currency } },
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
        <label className={controls.field}>
          Category
          <select className={controls.input} required value={item} onChange={(e) => setItem(e.target.value)}>
            <option value="">Choose…</option>
            {items.data?.map((known) => (
              <option key={known.item} value={known.item}>
                {known.category}: {known.item}
              </option>
            ))}
          </select>
        </label>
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
