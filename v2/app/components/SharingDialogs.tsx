import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { isChangedElsewhere } from '../data/api.ts'
import type { AccountDetails, Group } from '../data/sharing-types.ts'
import type { Retries } from '../data/retries.ts'
import { useChange, usePerson } from '../data/sharing.ts'
import { ChangedElsewhere } from './ChangedElsewhere.tsx'
import controls from './Controls.module.css'
import { Dialog } from './Dialog.tsx'
import form from './NoteDialogs.module.css'
import { Sheet } from './Sheet.tsx'
import styles from './SharingDialogs.module.css'

export type Change = Parameters<ReturnType<typeof useChange>['mutate']>[0]

function Problem({ error }: { error: Error | null }) {
  if (!error) return null
  return (
    <p className={controls.error} role="alert">
      {error.message}
    </p>
  )
}

interface TextDialogProps {
  title: string
  label: string
  action: string
  type?: 'text' | 'email'
  initial?: string
  children?: ReactNode
  change: (text: string) => Change
  onSaved?: () => unknown
  onClose: () => void
}

/** Asks for one line of text and saves it. */
export function TextDialog(props: TextDialogProps) {
  const { title, label, action, type = 'text', initial = '', children, change, onSaved, onClose } = props
  const save = useChange()
  const [text, setText] = useState(initial)
  const close = () => {
    if (!save.isPending) onClose()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate(change(text.trim()), {
      onSuccess: () => {
        onSaved?.()
        onClose()
      },
    })
  }

  return (
    <Dialog title={title} onClose={close}>
      <form className={form.form} onSubmit={submit}>
        <label className={controls.field}>
          {label}
          <input
            className={controls.input}
            type={type}
            required
            maxLength={type === 'email' ? 254 : 80}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        {children}
        <Problem error={save.error} />
        <div className={form.actions}>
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

interface ConfirmDialogProps {
  title: string
  text: string
  action: string
  change: Change
  onClose: () => void
  /** After the change, if that is something else than closing. */
  onDone?: () => void
  /** Before the data is read again. */
  onSaved?: () => void | Promise<void>
  /** For a payment: reads it anew, after the change was refused because it was changed elsewhere. */
  onNewest?: () => void
  /** Told of that refusal, for what stays open behind this. */
  onElsewhere?: (refused: Error) => void
  /** Of what stays open behind this, so that a try from here is known after it was closed. */
  retries?: Retries
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const { title, text, action, change, onClose, onDone = onClose, onSaved, onNewest, onElsewhere, retries } = props
  const save = useChange(onSaved, retries)
  const elsewhere = onNewest && isChangedElsewhere(save.error) ? save.error!.message : ''
  const close = () => {
    if (!save.isPending) onClose()
  }
  return (
    <Dialog title={title} onClose={close}>
      <div className={form.form}>
        <p>{text}</p>
        {elsewhere ? <ChangedElsewhere message={elsewhere} onNewest={onNewest!} /> : <Problem error={save.error} />}
        <div className={form.actions}>
          <button type="button" className={controls.quietButton} onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <button
            type="button"
            className={controls.dangerButton}
            disabled={save.isPending || Boolean(elsewhere)}
            onClick={() =>
              save.mutate(change, {
                onSuccess: onDone,
                onError: (failed) => {
                  if (isChangedElsewhere(failed)) onElsewhere?.(failed)
                },
              })
            }
          >
            {action}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

/** Each box saves at once. A box shows what the server has, so it never claims an unsaved share. */
export function ShareDialog({ account, groups, onClose }: { account: AccountDetails; groups: Group[]; onClose: () => void }) {
  const save = useChange()
  // Until the save is through, another tick would replace its error. A ref, because two taps can come
  // before the next render. The boxes are not disabled: that would take the focus away.
  const saving = useRef(false)
  const { person } = usePerson()
  const others = groups
    .map((group) => ({ ...group, members: group.members.filter((member) => member.id !== person?.id) }))
    .filter((group) => group.members.length > 0)

  function toggle(change: Change) {
    if (saving.current) return
    saving.current = true
    save.mutate(change, { onSettled: () => (saving.current = false) })
  }

  return (
    <Sheet
      title={`Who sees ${account.name}?`}
      about="Whoever you tick sees this account with its transactions and notes, and the names of your categories. They can set the category of a transaction and add notes, and nothing else."
      onClose={onClose}
    >
      {others.length === 0 && (
        <p className={styles.text}>There is nobody to share with yet. First invite somebody to a group.</p>
      )}
      {others.map((group) => (
        <fieldset key={group.id} className={styles.group}>
          <legend>{group.name}</legend>
          {group.members.map((member) => {
            const shared = account.shares.some((share) => share.groupId === group.id && share.personId === member.id)
            return (
              <label key={member.id} className={styles.choice}>
                <input
                  type="checkbox"
                  checked={shared}
                  onChange={() =>
                    toggle({
                      method: shared ? 'DELETE' : 'PUT',
                      path: `accounts/${account.id}/shares/${group.id}/${member.id}`,
                    })
                  }
                />
                <span>
                  {member.name} <small>{member.email}</small>
                </span>
              </label>
            )
          })}
        </fieldset>
      ))}
      {save.error && (
        <div className={styles.text}>
          <Problem error={save.error} />
        </div>
      )}
      <div className={styles.done}>
        <button type="button" className={controls.button} onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  )
}
