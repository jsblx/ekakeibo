import { useState, type FormEvent, type ReactNode } from 'react'
import { useCategories } from '../data/queries.ts'
import { useChange } from '../data/sharing.ts'
import type { Category } from '../data/types.ts'
import { AmountInput } from './AmountInput.tsx'
import controls from './Controls.module.css'
import { Dialog } from './Dialog.tsx'
import form from './NoteDialogs.module.css'
import { ConfirmDialog, type Change } from './SharingDialogs.tsx'

/** The parts that the dialogs for adding and changing records are made of. */

interface TextProps {
  label: string
  value: string
  onChange: (value: string) => void
  type?: 'text' | 'date'
  required?: boolean
  maxLength?: number
  /** For amounts: phones then show digits. */
  decimal?: boolean
  /** An amount of money: its thousands are separated while it is typed. */
  amount?: boolean
}

export function TextField({ label, value, onChange, type = 'text', required = true, maxLength, decimal, amount }: TextProps) {
  const shared = { className: controls.input, inputMode: decimal ? ('decimal' as const) : undefined, required, maxLength, value }
  return (
    <label className={controls.field}>
      {label}
      {amount ? (
        <AmountInput {...shared} onChange={onChange} />
      ) : (
        <input {...shared} type={type} onChange={(event) => onChange(event.target.value)} />
      )}
    </label>
  )
}

export function Pair({ children }: { children: ReactNode }) {
  return <div className={form.pair}>{children}</div>
}

/** The categories of one person, by group. */
function useCategoryGroups(ownerId?: string) {
  const categories = useCategories()
  const offered = (categories.data ?? []).filter((known) => (ownerId ? known.ownerId === ownerId : known.isMine))
  const groups = new Map<string, Category[]>()
  for (const known of offered) groups.set(known.category, [...(groups.get(known.category) ?? []), known])
  return { offered, groups: [...groups] }
}

const optionGroups = (groups: [string, Category[]][]) =>
  groups.map(([group, members]) => (
    <optgroup key={group} label={group}>
      {members.map((known) => (
        <option key={known.id} value={known.id}>
          {known.item}
        </option>
      ))}
    </optgroup>
  ))

/**
 * What a select of categories offers: one's own, or with `ownerId` those of the owner of a shared
 * account. `none` is what stands for no category.
 */
export function CategoryOptions({ none, ownerId }: { none: string; ownerId?: string }) {
  const { groups } = useCategoryGroups(ownerId)
  return (
    <>
      <option value="">{none}</option>
      {optionGroups(groups)}
    </>
  )
}

export function CategoryField({
  ownerId,
  value,
  onChange,
  required = false,
}: {
  /** Left out: one's own. */
  ownerId?: string
  value: string
  onChange: (id: string, category: Category | undefined) => void
  required?: boolean
}) {
  const { offered, groups } = useCategoryGroups(ownerId)
  return (
    <label className={controls.field}>
      Category
      <select
        className={controls.input}
        required={required}
        value={value}
        onChange={(event) => onChange(event.target.value, offered.find((known) => known.id === event.target.value))}
      >
        <option value="">{required ? 'Choose…' : 'No category'}</option>
        {optionGroups(groups)}
      </select>
    </label>
  )
}

interface RecordDialogProps {
  title: string
  action: string
  children: ReactNode
  /** The change to save, or a text that says what is wrong with what was typed. */
  read: () => Change | string
  /** For a record that is there already. */
  remove?: { title: string; text: string; change: Change }
  /** Opens with the question whether to delete, as chosen from the menu of a row. */
  startRemoving?: boolean
  /** Leaves the page of the record, before the data is read again. */
  onRemoved?: () => void | Promise<void>
  onClose: () => void
}

/** A form that saves one record, and can delete it after asking once more. */
export function RecordDialog({
  title,
  action,
  children,
  read,
  remove,
  startRemoving = false,
  onRemoved,
  onClose,
}: RecordDialogProps) {
  const save = useChange()
  const [problem, setProblem] = useState('')
  const [removing, setRemoving] = useState(startRemoving)
  const close = () => {
    if (!save.isPending) onClose()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const change = read()
    if (typeof change === 'string') {
      setProblem(change)
      return
    }
    setProblem('')
    save.mutate(change, { onSuccess: onClose })
  }

  if (removing && remove) {
    return (
      <ConfirmDialog
        {...remove}
        action="Delete"
        // Who asked for nothing but the deletion is not shown the form instead.
        onClose={startRemoving ? onClose : () => setRemoving(false)}
        onDone={onClose}
        onSaved={onRemoved}
      />
    )
  }
  const shown = problem || save.error?.message
  return (
    <Dialog title={title} onClose={close}>
      {/* What was wrong is no longer said once something else is typed. */}
      <form className={form.form} onSubmit={submit} onChange={() => setProblem('')}>
        {children}
        {shown && (
          <p className={controls.error} role="alert">
            {shown}
          </p>
        )}
        <div className={form.actions}>
          {remove && (
            <button
              type="button"
              className={`${controls.quietButton} ${form.first}`}
              disabled={save.isPending}
              onClick={() => setRemoving(true)}
            >
              Delete…
            </button>
          )}
          <button type="button" className={controls.quietButton} onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <button type="submit" className={controls.button} disabled={save.isPending}>
            {action}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
