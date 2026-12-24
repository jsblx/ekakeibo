import { useState, type FormEvent, type ReactNode } from 'react'
import { CURRENCIES } from '../data/money.ts'
import type { AccountDetails, Group } from '../data/sharing-types.ts'
import { useChange, usePerson } from '../data/sharing.ts'
import controls from './Controls.module.css'
import { Dialog } from './Dialog.tsx'
import form from './NoteDialogs.module.css'
import styles from './SharingDialogs.module.css'

type Change = Parameters<ReturnType<typeof useChange>['mutate']>[0]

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

export function AddAccountDialog({ onClose }: { onClose: () => void }) {
  const [currency, setCurrency] = useState(CURRENCIES[0]!)
  return (
    <TextDialog
      title="Add account"
      label="Name"
      action="Add account"
      change={(name) => ({ method: 'POST', path: 'accounts', body: { name, currency } })}
      onClose={onClose}
    >
      <label className={controls.field}>
        Currency (cannot be changed later)
        <select className={controls.input} value={currency} onChange={(event) => setCurrency(event.target.value)}>
          {CURRENCIES.map((code) => (
            <option key={code}>{code}</option>
          ))}
        </select>
      </label>
    </TextDialog>
  )
}

interface ConfirmDialogProps {
  title: string
  text: string
  action: string
  change: Change
  onClose: () => void
}

export function ConfirmDialog({ title, text, action, change, onClose }: ConfirmDialogProps) {
  const save = useChange()
  const close = () => {
    if (!save.isPending) onClose()
  }
  return (
    <Dialog title={title} onClose={close}>
      <div className={form.form}>
        <p>{text}</p>
        <Problem error={save.error} />
        <div className={form.actions}>
          <button type="button" className={controls.quietButton} onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <button
            type="button"
            className={controls.dangerButton}
            disabled={save.isPending}
            onClick={() => save.mutate(change, { onSuccess: onClose })}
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
  const { person } = usePerson()
  const others = groups
    .map((group) => ({ ...group, members: group.members.filter((member) => member.id !== person?.id) }))
    .filter((group) => group.members.length > 0)

  return (
    <Dialog title={`Share ${account.name}`} onClose={onClose}>
      <div className={form.form}>
        <p>Whoever you tick can see this account, but cannot change it.</p>
        {others.length === 0 && <p>There is nobody to share with yet. First invite somebody to a group.</p>}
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
                      save.mutate({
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
        <Problem error={save.error} />
        <div className={form.actions}>
          <button type="button" className={controls.button} onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Dialog>
  )
}
