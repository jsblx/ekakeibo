import { useRef, useState } from 'react'
import { formatDay } from '../data/dates.ts'
import { absolute, addAmounts, formatMoney, negate, readAmount, signOf, subtract } from '../data/money.ts'
import { MOST_PARTS, type Split } from '../data/transfer-types.ts'
import { useSplit } from '../data/transfers.ts'
import controls from './Controls.module.css'
import { Dialog } from './Dialog.tsx'
import { CategoryField, RecordDialog, TextField } from './Fields.tsx'
import { LoadState } from './Page.tsx'
import { ConfirmDialog } from './SharingDialogs.tsx'
import styles from './TransferDialogs.module.css'

/** Splits one transaction of one's own into parts with their own categories, or changes the parts. */
export function SplitDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, isError, refetch } = useSplit(id)
  if (data) return <SplitForm id={id} split={data} onClose={onClose} />
  return (
    <Dialog title="Split transaction" onClose={onClose}>
      <LoadState failed={isError} onRetry={() => void refetch()} />
      <div className={styles.row}>
        <button type="button" className={controls.quietButton} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  )
}

interface Draft {
  /** Names the fields while parts come and go. */
  key: number
  /** Only for a part that is saved. */
  id?: string
  amount: string
  categoryId: string
  isTransfer: boolean
}

function SplitForm({ id, split, onClose }: { id: string; split: Split; onClose: () => void }) {
  const { currency } = split.money
  const goesOut = signOf(split.money.amount) < 0
  const total = absolute(split.money.amount)
  const isSplit = split.parts.length > 1
  const made = useRef(split.parts.length + 1)
  const [parts, setParts] = useState<Draft[]>(() => {
    const saved = split.parts.map((part, key): Draft => ({
      key,
      id: part.id,
      amount: absolute(part.amount),
      categoryId: part.categoryId ?? '',
      isTransfer: part.isTransfer,
    }))
    // One that is not split yet gets a second part to fill in.
    return isSplit ? saved : [...saved, { key: saved.length, amount: '', categoryId: '', isTransfer: false }]
  })
  const [joining, setJoining] = useState(false)

  const change = (key: number, value: Partial<Draft>) =>
    setParts((before) => before.map((part) => (part.key === key ? { ...part, ...value } : part)))
  const amounts = parts.map((part) => readAmount(part.amount, currency))
  const left = subtract(total, addAmounts('0.00', ...amounts.filter((amount) => amount !== null)))
  const money = (amount: string) => formatMoney({ amount, currency })
  const signed = formatMoney(split.money, { signed: true })
  const hasTransfer = split.parts.some((part) => part.isTransfer)

  if (joining) {
    return (
      <ConfirmDialog
        title="Join the parts?"
        text={`The parts become one transaction of ${signed} again. It keeps their category only if all have the same one.${hasTransfer ? ' A transfer of one of the parts ends.' : ''}`}
        action="Join"
        change={{ method: 'DELETE', path: `transactions/${id}/split` }}
        onClose={() => setJoining(false)}
        onDone={onClose}
      />
    )
  }

  return (
    <RecordDialog
      title="Split transaction"
      action="Save"
      read={() => {
        if (amounts.some((amount) => amount === null || signOf(amount) === 0)) {
          return 'Give each part an amount above zero, like 12.50.'
        }
        if (signOf(left) !== 0) return `The parts must add up to ${money(total)}.`
        return {
          method: 'PUT',
          path: `transactions/${id}/split`,
          body: {
            parts: parts.map((part, i) => ({
              id: part.id,
              amount: goesOut ? negate(amounts[i]!) : amounts[i]!,
              categoryId: part.categoryId || null,
            })),
          },
        }
      }}
      remove={{
        title: 'Delete transaction?',
        text: `${split.description}, ${formatDay(split.date)}, ${signed}, with all its parts. ${hasTransfer ? 'The other side of a transfer stays, and counts as spending or income again. ' : ''}This cannot be undone.`,
        change: { method: 'DELETE', path: `transactions/${id}` },
      }}
      onClose={onClose}
    >
      <p>
        <strong>{split.description}</strong>
        <br />
        {formatDay(split.date)} · {signed} · {split.accountName}
      </p>
      {isSplit && <p className={styles.note}>To change the date, the description or the account, join the parts first.</p>}
      {parts.map((part, i) => (
        <fieldset key={part.key} className={styles.part}>
          <legend>Part {i + 1}</legend>
          <TextField
            label={`Amount in ${currency}`}
            decimal
            value={part.amount}
            onChange={(amount) => change(part.key, { amount })}
          />
          {part.isTransfer ? (
            <p className={styles.note}>A side of a transfer. Changing its amount ends the transfer.</p>
          ) : (
            <CategoryField value={part.categoryId} onChange={(categoryId) => change(part.key, { categoryId })} />
          )}
          {parts.length > 2 && (
            <button
              type="button"
              className={controls.quietButton}
              aria-label={`Remove part ${i + 1}`}
              onClick={() => setParts((before) => before.filter((one) => one.key !== part.key))}
            >
              Remove
            </button>
          )}
        </fieldset>
      ))}
      <p aria-live="polite">
        {signOf(left) < 0 ? `Too much: ${money(absolute(left))}` : `Left to give out: ${money(left)}`}
      </p>
      <div className={styles.buttons}>
        <button
          type="button"
          className={controls.quietButton}
          disabled={parts.length >= MOST_PARTS}
          onClick={() => {
            const key = made.current++
            setParts((before) => [...before, { key, amount: '', categoryId: '', isTransfer: false }])
          }}
        >
          Add part
        </button>
        {isSplit && (
          <button type="button" className={controls.quietButton} onClick={() => setJoining(true)}>
            Join into one…
          </button>
        )}
      </div>
    </RecordDialog>
  )
}
