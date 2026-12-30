import { useState, type FormEvent } from 'react'
import { formatDay, today } from '../data/dates.ts'
import { CURRENCIES, negate, readAmount, WRONG_AMOUNT } from '../data/money.ts'
import { useDeleteHolding, useSaveHolding } from '../data/queries.ts'
import type { Holding, HoldingKind } from '../data/types.ts'
import { CurrencyOptions } from './BookDialogs.tsx'
import controls from './Controls.module.css'
import { SelectField } from './Controls.tsx'
import { Dialog } from './Dialog.tsx'
import { Pair, TextField } from './Fields.tsx'
import styles from './HoldingDialog.module.css'
import { Money } from './Money.tsx'
import form from './NoteDialogs.module.css'

const KINDS: { kind: HoldingKind; label: string }[] = [
  { kind: 'investment', label: 'Investment' },
  { kind: 'asset', label: 'Other asset' },
  { kind: 'loan', label: 'Loan' },
  { kind: 'liability', label: 'Other liability' },
]

const isOwed = (kind: HoldingKind) => kind === 'loan' || kind === 'liability'

/** Adds a holding, or shows one: its values so far, a new value, its name and note, and deleting it. */
export function HoldingDialog({ holding, onClose }: { holding?: Holding; onClose: () => void }) {
  const save = useSaveHolding()
  const remove = useDeleteHolding()
  const [kind, setKind] = useState<HoldingKind>(holding?.kind ?? 'investment')
  const [name, setName] = useState(holding?.name ?? '')
  const [currency, setCurrency] = useState(holding?.currency ?? CURRENCIES[0]!)
  const [value, setValue] = useState('')
  const [asOf, setAsOf] = useState(() => today())
  const [note, setNote] = useState(holding?.note ?? '')
  const [problem, setProblem] = useState('')
  const [removing, setRemoving] = useState(false)
  const busy = save.isPending || remove.isPending
  const close = () => {
    if (!busy) onClose()
  }
  const valueLabel = isOwed(kind) ? 'Still owed' : 'Value'

  function submit(event: FormEvent) {
    event.preventDefault()
    // Of a holding that is there, the value may stay as it is.
    const keeps = holding !== undefined && !value.trim()
    const typed = keeps ? holding.value : readAmount(value, currency)
    if (typed === null) {
      setProblem(WRONG_AMOUNT)
      return
    }
    save.mutate(
      {
        id: holding?.id,
        name: name.trim(),
        kind,
        currency,
        value: typed,
        asOf: keeps ? holding.asOf : asOf,
        note: note.trim() || undefined,
      },
      { onSuccess: onClose },
    )
  }

  if (removing && holding) {
    return (
      <Dialog title="Delete holding?" onClose={() => setRemoving(false)}>
        <div className={form.form}>
          <p>{holding.name} is deleted with its values. This cannot be undone.</p>
          <div className={form.actions}>
            <button type="button" className={controls.quietButton} disabled={busy} onClick={() => setRemoving(false)}>
              Cancel
            </button>
            <button
              type="button"
              className={controls.dangerButton}
              disabled={busy}
              onClick={() => remove.mutate(holding.id, { onSuccess: onClose })}
            >
              Delete
            </button>
          </div>
        </div>
      </Dialog>
    )
  }

  const shown = problem || save.error?.message
  return (
    <Dialog title={holding ? holding.name : 'Add holding'} onClose={close}>
      <form className={form.form} onSubmit={submit} onChange={() => setProblem('')}>
        {holding ? (
          <>
            <section aria-label="Value history">
              <h3 className={styles.heading}>{isOwed(kind) ? 'Owed so far' : 'Values so far'}</h3>
              <ol className={styles.history}>
                {holding.history.toReversed().map((entry, index) => (
                  <li key={index}>
                    <span>{formatDay(entry.date)}</span>
                    <span className={styles.amount}>
                      <Money money={{ amount: isOwed(kind) ? negate(entry.value) : entry.value, currency }} />
                    </span>
                  </li>
                ))}
              </ol>
            </section>
            <fieldset className={styles.update}>
              <legend className={styles.heading}>Update value</legend>
              <Pair>
                <TextField label={`${valueLabel} now`} amount decimal required={false} value={value} onChange={setValue} />
                <TextField label="As of" type="date" value={asOf} onChange={setAsOf} />
              </Pair>
            </fieldset>
            <TextField label="Name" maxLength={80} value={name} onChange={setName} />
          </>
        ) : (
          <>
            <SelectField label="Kind" value={kind} onChange={(chosen) => setKind(chosen as HoldingKind)}>
              {KINDS.map((one) => (
                <option key={one.kind} value={one.kind}>
                  {one.label}
                </option>
              ))}
            </SelectField>
            <TextField label="Name" maxLength={80} value={name} onChange={setName} />
            <Pair>
              <TextField label={valueLabel} amount decimal value={value} onChange={setValue} />
              <SelectField label="Currency" value={currency} onChange={setCurrency}>
                <CurrencyOptions />
              </SelectField>
            </Pair>
            <TextField label="As of" type="date" value={asOf} onChange={setAsOf} />
          </>
        )}
        <TextField label="Note (optional)" maxLength={200} required={false} value={note} onChange={setNote} />
        {shown && (
          <p className={controls.error} role="alert">
            {shown}
          </p>
        )}
        <div className={form.actions}>
          {holding && (
            <button
              type="button"
              className={`${controls.quietButton} ${form.first}`}
              disabled={busy}
              onClick={() => setRemoving(true)}
            >
              Delete…
            </button>
          )}
          <button type="button" className={controls.quietButton} onClick={close} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={controls.button} disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  )
}
