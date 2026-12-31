import { useEffect, useId, useReducer, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { AmountInput } from './AmountInput.tsx'
import { ApiError, isChangedElsewhere, isUnanswered } from '../data/api.ts'
import { formatDay } from '../data/dates.ts'
import { wordsOf } from '../data/import-detect.ts'
import { CURRENCIES, formatMoney, signOf, type Currency } from '../data/money.ts'
import { useAccounts, useCategories } from '../data/queries.ts'
import { noRetries } from '../data/retries.ts'
import { useChange } from '../data/sharing.ts'
import { MOST_PARTS } from '../data/transfer-types.ts'
import { useLooseEntry, useSharedPayment, useSplit } from '../data/transfers.ts'
import {
  MOST_NOTE,
  MOST_PART_NOTE,
  type LooseEntry,
  type SharedPayment,
  type Transaction,
} from '../data/types.ts'
import { ChangedElsewhere } from './ChangedElsewhere.tsx'
import controls from './Controls.module.css'
import { TickField, ToggleField } from './Controls.tsx'
import { Dialog } from './Dialog.tsx'
import { CategoryPicker } from './CategoryPicker.tsx'
import { CategoryField } from './Fields.tsx'
import { Icon } from './Icon.tsx'
import { looseAccount, NOT_IN_ACCOUNT_LABEL } from './looseAccount.ts'
import form from './forms.module.css'
import { LoadState } from './Page.tsx'
import { PairDialog } from './PairDialog.tsx'
import {
  combined,
  endedTransfers,
  fillIn,
  isChanged,
  isMemberChanged,
  memberRequest,
  memberStart,
  newPayment,
  partsState,
  savedEntry,
  savedFromList,
  savedSplit,
  startDraft,
  toRequest,
  update,
  withSign,
  type DraftAction,
  type MemberDraft,
  type PartsState,
  type Saved,
} from './paymentDraft.ts'
import styles from './PaymentDrawer.module.css'
import { ConfirmDialog } from './SharingDialogs.tsx'
import { Sheet } from './Sheet.tsx'

/** What the drawer opens with, as chosen from the menu of a row. */
export type TransactionStart = 'edit' | 'split' | 'pair' | 'delete'

/**
 * The one drawer that adds, edits and splits a payment, and an entry that is in no account. On somebody else's account, it only sets the
 * category and the notes.
 *
 * A saved payment of one's own is read from the server before anything can be done with it, and kept as
 * it was read. A save has all that was in it and all that is to be; if the payment has changed since, the
 * server combines the two or refuses. Without a connection it opens as the list shows it.
 * The rules are in paymentDraft.ts.
 */
export function PaymentDrawer({
  transaction: given,
  entry: givenEntry,
  accountId = '',
  currency,
  start = 'edit',
  onClose,
}: {
  transaction?: Transaction
  /** Instead of a transaction: an entry that is in no account. */
  entry?: LooseEntry
  /** For a new payment: the account that the page shows, or `looseAccount()`. */
  accountId?: string
  /** For a new payment: the only currency it can be in, so only accounts in it are offered. */
  currency?: Currency
  start?: TransactionStart
  onClose: () => void
}) {
  const [transaction] = useState(given)
  const [entry] = useState(givenEntry)
  const [blank] = useState(() => newPayment(accountId, currency))
  const [pairing, setPairing] = useState(start === 'pair')

  if (entry) return <EntryDrawer entry={entry} start={start} onClose={onClose} />
  if (!transaction) return <OwnPayment saved={blank} onClose={onClose} />
  if (!transaction.isMine) return <MemberDrawer transaction={transaction} onClose={onClose} />
  if (pairing) return <PairDialog transaction={transaction} onClose={onClose} />
  return <SavedPayment transaction={transaction} start={start} onPair={() => setPairing(true)} onClose={onClose} />
}

/** Counts the reads, so that each has a key of its own and none can get the answer to another. */
let openings = 0
const nextOpening = () => ++openings

interface SavedProps {
  transaction: Transaction
  onPair: () => void
  onClose: () => void
}

/** "Open newest version" starts it over, with a new read and a new draft. */
function SavedPayment({ start, ...props }: SavedProps & { start: TransactionStart }) {
  const [opened, setOpened] = useState(() => ({ opening: nextOpening(), start }))
  return (
    <ReadPayment
      key={opened.opening}
      {...props}
      {...opened}
      onNewest={() => setOpened({ opening: nextOpening(), start: 'edit' })}
    />
  )
}

function ReadPayment({
  transaction,
  opening,
  start,
  onNewest,
  onPair,
  onClose,
}: SavedProps & { opening: number; start: TransactionStart; onNewest: () => void }) {
  const { data, error, refetch } = useSplit(transaction.id, opening)
  // The first answer is kept: the fields and the version that a save names are of the same moment.
  const [saved, setSaved] = useState<Saved | null>(null)
  if (!saved && data) setSaved({ ...savedSplit(transaction.id, data), addedBy: transaction.addedBy })
  // Without a connection, as the list shows it. Only the deletion needs the server's own.
  if (!saved && !data && start !== 'delete' && isUnanswered(error)) {
    const listed = savedFromList(transaction)
    if (listed) setSaved({ ...listed, addedBy: transaction.addedBy })
  }
  if (!saved) {
    const title = start === 'delete' ? 'Delete transaction?' : `Edit ${transaction.description}`
    return <Reading title={title} error={error} onRetry={() => void refetch()} onClose={onClose} />
  }
  // Who asked for nothing but the deletion is not shown the form.
  if (start === 'delete') {
    return <ConfirmDialog {...deletion(saved)} action="Delete" onClose={onClose} onNewest={onNewest} />
  }
  return (
    <OwnPayment saved={saved} splitAtOnce={start === 'split'} onNewest={onNewest} onPair={onPair} onClose={onClose} />
  )
}

/**
 * An entry that is in no account. It opens with what the list shows, whose version a save names;
 * "Open newest version" reads it anew.
 */
function EntryDrawer({ entry, start, onClose }: { entry: LooseEntry; start: TransactionStart; onClose: () => void }) {
  // 0 as long as it is what the list showed.
  const [opening, setOpening] = useState(0)
  const [saved] = useState(() => savedEntry(entry))
  const props = { onNewest: () => setOpening(nextOpening()), onClose }
  if (opening) return <ReadEntry key={opening} entry={entry} opening={opening} {...props} />
  if (start === 'delete') return <ConfirmDialog {...deletion(saved)} action="Delete" {...props} />
  return <OwnPayment saved={saved} {...props} />
}

function ReadEntry({
  entry,
  opening,
  ...props
}: {
  entry: LooseEntry
  opening: number
  onNewest: () => void
  onClose: () => void
}) {
  const { data, error, refetch } = useLooseEntry(entry.id, opening)
  const [saved, setSaved] = useState<Saved | null>(null)
  if (!saved && data) setSaved(savedEntry(data))
  if (saved) return <OwnPayment saved={saved} {...props} />
  return (
    <Reading
      title={`Edit ${entry.description}`}
      what="entry"
      error={error}
      onRetry={() => void refetch()}
      onClose={props.onClose}
    />
  )
}

/** What stands in the drawer until the payment is read. */
function Reading({
  title,
  what = 'payment',
  error,
  onRetry,
  onClose,
}: {
  title: string
  what?: 'payment' | 'entry'
  error: Error | null
  onRetry: () => void
  onClose: () => void
}) {
  const gone = error instanceof ApiError && error.status === 404
  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        <div className={styles.save}>
          <button type="button" className={controls.quietButton} onClick={onClose}>
            {gone ? 'Close' : 'Cancel'}
          </button>
        </div>
      }
    >
      {gone ? (
        <p className={styles.gone} role="alert">
          This {what} is no longer there.
        </p>
      ) : (
        <LoadState failed={error !== null} onRetry={onRetry} />
      )}
    </Sheet>
  )
}

/** What deleting takes away, as it is saved and not as it may have been typed over. */
function deletion({ id, version, description, date, amount, direction, currency, parts, isTransfer, isLoose }: Saved) {
  const money = formatMoney({ amount: withSign(amount, direction), currency: currency! }, { signed: true })
  const endsTransfer = isTransfer || parts?.some((part) => part.isTransfer)
  return {
    title: isLoose ? 'Delete entry?' : 'Delete transaction?',
    text: `${description}, ${formatDay(date)}, ${money}${parts ? ', with all its parts' : ''}. ${endsTransfer ? 'The other side of the transfer stays, and counts as spending or income again. ' : ''}This cannot be undone.`,
    change: { method: 'DELETE' as const, path: `${isLoose ? 'loose-entries' : 'transactions'}/${id}`, body: { version } },
  }
}

interface DrawerState<Typed> {
  typed: Typed
  /** The one thing that is wrong or did not work, until anything is changed. */
  error: string
  /**
   * Why the server refused a change because the payment is not as it was opened. Nothing that is typed
   * makes that otherwise, so it stays, and Save stays off.
   */
  elsewhere: string
  /** While it saves. Nothing can be typed then, so nothing that is typed can get lost. */
  busy: boolean
}

type DrawerEvent<Action> =
  | { type: 'change'; action: Action }
  | { type: 'begin' }
  | { type: 'fail'; error: string }
  | { type: 'elsewhere'; why: string }

/** What is typed in a drawer, how its saving goes, and where the focus is to be once that changed the fields. */
function useDrawer<Typed, Action>(
  start: () => Typed,
  change: (typed: Typed, action: Action) => Typed,
  firstFocus = '',
) {
  const formRef = useRef<HTMLFormElement>(null)
  const nextFocus = useRef(firstFocus)
  const [state, dispatch] = useReducer(
    (before: DrawerState<Typed>, event: DrawerEvent<Action>): DrawerState<Typed> => {
      switch (event.type) {
        case 'change':
          return { ...before, typed: change(before.typed, event.action), error: '' }
        case 'begin':
          return { ...before, error: '', busy: true }
        case 'fail':
          return { ...before, error: event.error, busy: false }
        case 'elsewhere':
          return { ...before, elsewhere: event.why, busy: false }
      }
    },
    undefined,
    () => ({ typed: start(), error: '', elsewhere: '', busy: false }),
  )

  useEffect(() => {
    // What is disabled takes no focus, so it waits until the saving is over.
    if (state.busy || !nextFocus.current) return
    formRef.current?.closest('dialog')?.querySelector<HTMLElement>(nextFocus.current)?.focus()
    nextFocus.current = ''
  })

  const fail = (error: string, focus: string) => {
    nextFocus.current = focus
    dispatch({ type: 'fail', error })
  }

  return {
    ...state,
    formRef,
    /** `focus` is where the focus goes next, for a button that adds or takes away fields. */
    act: (action: Action, focus = '') => {
      nextFocus.current = focus
      dispatch({ type: 'change', action })
    },
    begin: () => dispatch({ type: 'begin' }),
    /** What is wrong with what was typed. */
    fail,
    /** A change that was not saved. `focus` is where to try again from. */
    refused: (failed: Error, focus: string) => {
      if (!isChangedElsewhere(failed)) return fail(failed.message, focus)
      nextFocus.current = ''
      dispatch({ type: 'elsewhere', why: failed.message })
    },
  }
}

/** Under the form, always in sight. Each line says one thing and none hides another; an empty one takes no room. */
function DrawerFooter({
  formId,
  error,
  elsewhere,
  busy,
  onNewest,
  onClose,
  endsTransfer = false,
  parts,
  onRest,
}: {
  formId: string
  error: string
  elsewhere: string
  busy: boolean
  onNewest?: () => void
  onClose: () => void
  endsTransfer?: boolean
  parts?: PartsState
  onRest?: () => void
}) {
  return (
    <>
      {elsewhere && (
        <div className={styles.says}>
          <ChangedElsewhere message={elsewhere} onNewest={onNewest!} />
        </div>
      )}
      {error && (
        <p className={`${styles.says} ${styles.over}`} role="alert">
          {error}
        </p>
      )}
      <p id={`${formId}-ends`} className={`${styles.says} ${styles.low}`} aria-live="polite">
        {endsTransfer && 'A transfer ends when you save. Both sides count as spending or income again.'}
      </p>
      {parts && (
        <div className={styles.status}>
          <p role="status" className={parts.tone === 'plain' ? undefined : styles[parts.tone]}>
            {parts.money && <b>{parts.money}</b>}
            {parts.money ? ` ${parts.text}` : parts.text}
          </p>
          {parts.rest && (
            <button type="button" className={styles.link} disabled={busy} onClick={onRest}>
              Put it in part {parts.rest.part + 1}
            </button>
          )}
        </div>
      )}
      <div className={styles.save}>
        <button type="button" className={controls.quietButton} onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button
          type="submit"
          form={formId}
          data-save
          className={controls.button}
          disabled={busy || Boolean(elsewhere) || parts?.canSave === false}
        >
          Save
        </button>
      </div>
    </>
  )
}

function OwnPayment({
  saved,
  splitAtOnce = false,
  onNewest,
  onPair,
  onClose,
}: {
  /** Must stay the same as long as this is open. */
  saved: Saved
  splitAtOnce?: boolean
  /** These two are for a payment that is saved. */
  onNewest?: () => void
  onPair?: () => void
  onClose: () => void
}) {
  const formId = useId()
  const accounts = useAccounts()
  const categories = useCategories()
  const [retries] = useState(noRetries)
  const save = useChange(undefined, retries)
  // The same name each time a new part is sent, so that a try that did arrive is known.
  const [newIds] = useState(() => new Map<number, string>())
  const newId = (key: number) => newIds.get(key) ?? newIds.set(key, crypto.randomUUID()).get(key)!
  // Opened from the list, without a connection. What needs the server's own state waits for one.
  const fromList = saved.id !== undefined && saved.version === undefined
  // A new payment that was asked for in one currency can go to no account of another.
  const only = saved.id ? undefined : saved.currency
  // A new payment can also go to an account that is shared with the person. One that is saved stays with one's own.
  const mine =
    accounts.data?.filter((account) => (account.isMine || !saved.id) && (!only || account.currency === only)) ?? []
  const [removing, setRemoving] = useState(false)
  // A category rule from this payment: whether it is wanted, its words once they are typed, and whether it is saved.
  const saveRule = useChange()
  const [rule, setRule] = useState<{ wanted: boolean; words: string | null; made: boolean }>({
    wanted: false,
    words: null,
    made: false,
  })
  const { typed, error, elsewhere, busy, formRef, act, begin, fail, refused } = useDrawer(
    () => startDraft(saved, { split: splitAtOnce }),
    update,
    splitAtOnce && !saved.isTransfer ? '[data-part="0"]' : saved.id ? '' : '[data-amount]',
  )

  // Everything below asks paymentDraft.ts, and works nothing out itself.
  const draft = fillIn(saved, typed, mine, categories.data ?? [])
  const { parts, currency } = draft
  // On an account of somebody else: a plain payment, in one of the owner's categories.
  const owner = mine.find((account) => account.id === draft.accountId && !account.isMine)
  const state = partsState(draft, currency)
  const endsTransfer = endedTransfers(saved, draft).length > 0
  const changed = isChanged(saved, typed)
  // Offered once a category is chosen that the payment did not have. Rules are for one's own categories.
  const ruleOffered =
    !parts && !saved.isTransfer && !draft.isLoose && !owner && draft.categoryId !== '' && draft.categoryId !== saved.categoryId
  // Until other words are typed: those of the description, without numbers, which change from one visit to the next.
  const ruleWords =
    rule.words ??
    wordsOf(draft.description)
      .filter((word) => !/\p{N}/u.test(word))
      .join(' ')
      .slice(0, 80)
  const ruleItem = categories.data?.find(({ id }) => id === draft.categoryId)?.item ?? 'this category'

  const edit = (fields: Extract<DraftAction, { type: 'edit' }>['fields']) => act({ type: 'edit', fields })
  const close = () => {
    if (!busy) onClose()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || elsewhere || !state.canSave) return
    const request = toRequest(saved, draft)
    if ('wrong' in request) {
      fail(request.wrong, request.field ? `[data-${request.field}]` : '[data-save]')
      return
    }
    // An entry in no account is no payment yet: its changes are not combined.
    const savePayment = () =>
      save.mutate(saved.id && !saved.isLoose ? combined(request, saved, draft, newId) : request, {
        onSuccess: onClose,
        onError: (failed) => refused(failed, '[data-save]'),
      })
    if (!ruleOffered || !rule.wanted || rule.made) {
      begin()
      savePayment()
      return
    }
    if (!ruleWords.trim()) {
      fail('Type the words that the rule looks for, or untick it.', '[data-rule-words]')
      return
    }
    begin()
    // The rule first: if it is refused, nothing is saved yet and its words can be changed.
    saveRule.mutate(
      { method: 'POST', path: 'category-rules', body: { words: ruleWords, categoryId: draft.categoryId } },
      {
        onSuccess: () => {
          setRule({ ...rule, made: true })
          savePayment()
        },
        onError: (failed) => fail(failed.message, '[data-rule-words]'),
      },
    )
  }

  function endTransfer() {
    begin()
    save.mutate(
      { method: 'DELETE', path: `transactions/${saved.id}/transfer`, body: { version: saved.version } },
      { onSuccess: onClose, onError: (failed) => refused(failed, '[data-end-transfer]') },
    )
  }

  if (removing) {
    return (
      <ConfirmDialog
        {...deletion(saved)}
        action="Delete"
        retries={retries}
        onClose={() => setRemoving(false)}
        onDone={onClose}
        onNewest={onNewest}
        // Cancel leads back to the drawer, which then says so too.
        onElsewhere={(failed) => refused(failed, '')}
      />
    )
  }

  const title = saved.id ? `Edit ${saved.description}` : 'Add transaction'

  if (accounts.data && !mine.length && !draft.isLoose) {
    return (
      <Dialog title={title} onClose={onClose}>
        <div className={form.form}>
          <p>
            A transaction belongs to an account, and you have {only ? `none in ${only}` : 'none'} yet.
          </p>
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

  const other = saved.other
  // The same figure in another currency is other money, so an entry goes into an account of its own.
  const offered = saved.isLoose ? mine.filter((account) => account.currency === saved.currency) : mine

  return (
    <Sheet
      title={title}
      onClose={close}
      keepOpen={changed || Boolean(elsewhere)}
      footer={
        <DrawerFooter
          formId={formId}
          error={error}
          elsewhere={elsewhere}
          busy={busy}
          onNewest={onNewest}
          onClose={close}
          endsTransfer={endsTransfer}
          parts={state}
          onRest={() => act({ type: 'put-rest', currency }, `[data-part="${state.rest?.part}"]`)}
        />
      }
    >
      <form id={formId} ref={formRef} onSubmit={submit} noValidate>
        <fieldset className={styles.form} disabled={busy}>
          <div className={styles.direction}>
            <ToggleField
              bare
              label="Paid or received"
              value={draft.direction}
              onChange={(direction) => edit({ direction })}
              options={[
                ['out', `Paid in ${currency}`],
                ['in', `Received in ${currency}`],
              ]}
            />
          </div>
          <div className={styles.row}>
            <AmountInput
              className={styles.amount}
              data-amount
              aria-label={`Amount in ${currency}`}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={draft.amount}
              onChange={(amount) => edit({ amount })}
            />
          </div>
          <label className={styles.row}>
            <span className={styles.label}>What for</span>
            <input
              data-description
              maxLength={200}
              autoComplete="off"
              value={draft.description}
              onChange={(event) => edit({ description: event.target.value })}
            />
          </label>
          {saved.isTransfer ? (
            <div className={styles.row}>
              <span className={styles.label}>Category</span>
              <span className={styles.fixed}>Transfer</span>
            </div>
          ) : parts ? (
            <>
              <div className={`${styles.row} ${styles.between}`}>
                <b>Split into {parts.length} parts</b>
                <button
                  type="button"
                  className={styles.link}
                  onClick={() => act({ type: 'join' }, '[data-category]')}
                >
                  Join into one
                </button>
              </div>
              {parts.map((part, i) => (
                <div
                  key={part.key}
                  className={`${styles.part} ${parts.length < 3 ? styles.two : ''}`}
                  role="group"
                  aria-label={`Part ${i + 1}`}
                >
                  <input
                    aria-label={`Note for part ${i + 1}`}
                    placeholder="Short note"
                    maxLength={MOST_PART_NOTE}
                    autoComplete="off"
                    value={part.note}
                    onChange={(event) => act({ type: 'edit-part', key: part.key, fields: { note: event.target.value } })}
                  />
                  <AmountInput
                    className={styles.partAmount}
                    data-part={i}
                    aria-label={`Amount of part ${i + 1} in ${currency}`}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0.00"
                    value={part.amount}
                    onChange={(amount) => act({ type: 'edit-part', key: part.key, fields: { amount } })}
                  />
                  {parts.length > 2 && (
                    <button
                      type="button"
                      className={controls.iconButton}
                      aria-label={`Remove part ${i + 1}`}
                      onClick={() => act({ type: 'remove-part', key: part.key }, '[data-add-part]')}
                    >
                      <Icon name="remove" />
                    </button>
                  )}
                  {saved.parts?.some(({ id, isTransfer }) => isTransfer && id === part.id) ? (
                    // What ends it is said above Save, once it does.
                    <p className={styles.transferPart}>A side of a transfer.</p>
                  ) : (
                    <CategoryPicker
                      className={styles.pick}
                      label={`Category of part ${i + 1}`}
                      none="No category"
                      value={part.categoryId}
                      onChange={(categoryId) => act({ type: 'edit-part', key: part.key, fields: { categoryId } })}
                    />
                  )}
                </div>
              ))}
              <button
                type="button"
                className={`${styles.link} ${styles.addPart}`}
                data-add-part
                disabled={parts.length >= MOST_PARTS}
                onClick={() => act({ type: 'add-part' }, `[data-part="${parts.length}"]`)}
              >
                Add a part
              </button>
            </>
          ) : (
            <div className={styles.row}>
              <span className={styles.label} aria-hidden="true">
                Category
              </span>
              <CategoryPicker
                className={styles.pick}
                data-category
                label="Category"
                none="Choose"
                ownerId={owner?.ownerId}
                // It has the focus after joining, which may end a transfer.
                aria-describedby={endsTransfer ? `${formId}-ends` : undefined}
                value={draft.categoryId}
                onChange={(categoryId) => edit({ categoryId })}
              />
              {!draft.isLoose && !owner && (
                <button
                  type="button"
                  className={styles.link}
                  aria-label="Split into parts"
                  onClick={() => act({ type: 'split' }, '[data-part="0"]')}
                >
                  Split
                </button>
              )}
            </div>
          )}
          {ruleOffered && !rule.made && (
            <>
              <div className={styles.text}>
                <TickField
                  label={`Also make a rule: later imports like this become ${ruleItem}`}
                  value={rule.wanted}
                  onChange={(wanted) => {
                    setRule({ ...rule, wanted })
                    // Says nothing new about the payment, and takes away what was wrong with the rule.
                    edit({})
                  }}
                />
              </div>
              {rule.wanted && (
                <label className={styles.row}>
                  <span className={styles.label}>Rule words</span>
                  <input
                    data-rule-words
                    maxLength={80}
                    autoComplete="off"
                    value={ruleWords}
                    onChange={(event) => {
                      setRule({ ...rule, words: event.target.value })
                      edit({})
                    }}
                  />
                </label>
              )}
            </>
          )}
          {ruleOffered && rule.made && <p className={styles.text}>The rule for “{ruleWords}” is added.</p>}
          <label className={styles.row}>
            <span className={styles.label}>Account</span>
            <select
              value={draft.hasAccount ? draft.accountId : ''}
              onChange={(event) => {
                const accountId = event.target.value
                const next = mine.find((account) => account.id === accountId && !account.isMine)
                // The categories of one person do not fit the account of another.
                edit(next?.ownerId === owner?.ownerId ? { accountId } : { accountId, categoryId: '' })
              }}
            >
              {!draft.hasAccount && <option value="">Choose</option>}
              {offered.map(({ id, name, currency: of, isMine, ownerName }) => (
                // Only one's own payment has parts.
                <option key={id} value={id} disabled={!isMine && parts !== null}>
                  {isMine ? `${name} (${of})` : `${name} (${ownerName}, ${of})`}
                </option>
              ))}
              {/* Home asks for one currency and adds to what is in its accounts, so an entry in none is added on Transactions. */}
              {(!saved.id || saved.isLoose) && !only && (
                // Only a payment has parts.
                <optgroup label={NOT_IN_ACCOUNT_LABEL} disabled={parts !== null}>
                  {CURRENCIES.map((of) => (
                    <option key={of} value={looseAccount(of)}>
                      {NOT_IN_ACCOUNT_LABEL}, {of}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          {draft.isLoose ? (
            <p className={styles.text}>
              Lent, owed or paid ahead. Only you see it, and it is in no balance and no budget.
              {saved.isLoose &&
                ` Once the money is there, choose the account.${offered.length < mine.length ? ` Only those in ${saved.currency} are offered.` : ''}`}
            </p>
          ) : (
            saved.isLoose && (
              <p className={styles.text}>When you save, this becomes a payment on this account and counts from then on.</p>
            )
          )}
          <label className={styles.row}>
            <span className={styles.label}>Date</span>
            <input
              data-date
              type="date"
              value={draft.date}
              onChange={(event) => edit({ date: event.target.value })}
            />
          </label>
          <label className={styles.row}>
            <span className={styles.label}>Note</span>
            <input
              data-note
              maxLength={MOST_NOTE}
              autoComplete="off"
              placeholder="Optional"
              value={draft.note}
              onChange={(event) => edit({ note: event.target.value })}
            />
          </label>
          {!draft.isLoose && !saved.isTransfer && (
            // Not called a note: that is the comment above.
            <div className={styles.text}>
              <TickField
                label="Placeholder until the bank's record arrives"
                value={draft.isNote}
                onChange={(isNote) => edit({ isNote })}
              />
            </div>
          )}
          {saved.addedBy && <p className={styles.text}>Added by {saved.addedBy}</p>}
          {saved.isTransfer && (
            <p className={styles.text}>
              {other
                ? `A transfer with ${other.accountName}: ${formatMoney(other.money, { signed: true })} on ${formatDay(other.date)}.`
                : 'A transfer.'}{' '}
              It counts neither as spending nor as income.
            </p>
          )}
          {fromList && (
            <p className={styles.text}>
              No connection. This is the payment as this device last showed it. Saving, deleting and transfers need a
              connection.
            </p>
          )}
          {saved.id && !fromList && (
            <div className={styles.buttons}>
              {!saved.parts && saved.isTransfer && (
                <button
                  type="button"
                  data-end-transfer
                  className={controls.quietButton}
                  disabled={changed || Boolean(elsewhere)}
                  onClick={endTransfer}
                >
                  End transfer
                </button>
              )}
              {/* Nothing to move in an amount of zero. */}
              {!saved.parts && !saved.isTransfer && !saved.isLoose && signOf(saved.amount) !== 0 && (
                <button
                  type="button"
                  className={controls.quietButton}
                  disabled={changed || Boolean(elsewhere)}
                  onClick={onPair}
                >
                  Pair as transfer…
                </button>
              )}
              <button
                type="button"
                className={controls.quietButton}
                disabled={Boolean(elsewhere)}
                onClick={() => setRemoving(true)}
              >
                Delete…
              </button>
            </div>
          )}
          {saved.id && !saved.isLoose && !fromList && !saved.parts && changed && signOf(saved.amount) !== 0 && (
            <p className={styles.text}>
              Save or cancel your changes to use “{saved.isTransfer ? 'End transfer' : 'Pair as transfer…'}”.
            </p>
          )}
        </fieldset>
      </form>
    </Sheet>
  )
}

/**
 * On an account of somebody else: the category, and the notes where there is none yet or the note is
 * one's own. Nothing else can be changed there. It opens with what the list shows, which the save names
 * as seen; "Open newest version" reads the payment anew.
 */
function MemberDrawer({ transaction, onClose }: { transaction: Transaction; onClose: () => void }) {
  // 0 as long as it is what the list showed.
  const [opening, setOpening] = useState(0)
  const props = { onNewest: () => setOpening(nextOpening()), onClose }
  if (!opening) return <MemberForm payment={transaction} {...props} />
  return <ReadShared key={opening} id={transaction.id} opening={opening} {...props} />
}

interface MemberProps {
  onNewest: () => void
  onClose: () => void
}

function ReadShared({ id, opening, ...props }: MemberProps & { id: string; opening: number }) {
  const { data, error, refetch } = useSharedPayment(id, opening)
  const [payment, setPayment] = useState<SharedPayment | null>(null)
  if (!payment && data) setPayment(data)
  if (payment) return <MemberForm payment={payment} {...props} />
  return <Reading title="Category and note" error={error} onRetry={() => void refetch()} onClose={props.onClose} />
}

function MemberForm({
  payment,
  onNewest,
  onClose,
}: MemberProps & {
  /** Must stay the same as long as this is open. */
  payment: SharedPayment
}) {
  const formId = useId()
  const accounts = useAccounts()
  const save = useChange()
  const { typed, error, elsewhere, busy, formRef, act, begin, refused } = useDrawer(
    () => memberStart(payment),
    (before: MemberDraft, fields: Partial<MemberDraft>) => ({ ...before, ...fields }),
  )
  const ownerId = accounts.data?.find(({ id }) => id === payment.accountId)?.ownerId
  const close = () => {
    if (!busy) onClose()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || elsewhere) return
    // Also without a change: an earlier try whose answer got lost may have saved one.
    begin()
    const request = memberRequest(payment, typed)
    // What was changed elsewhere stays, unless it is changed here too. The server has to know whether this
    // was a part: what is chosen for one is never for the whole payment, nor the other way round.
    const seen = { ...request.body.seen, splitId: payment.splitId ?? null }
    save.mutate({ ...request, body: { ...request.body, seen, combine: true } }, {
      onSuccess: onClose,
      onError: (failed) => refused(failed, '[data-save]'),
    })
  }

  const noteField = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    writer: string | undefined,
    most: number,
  ): ReactNode =>
    writer ? (
      <p className={styles.text}>
        {label}, by {writer}: {value}
      </p>
    ) : (
      <label className={styles.row}>
        <span className={styles.label}>{label}</span>
        <input
          maxLength={most}
          autoComplete="off"
          placeholder="Optional"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    )

  return (
    <Sheet
      title="Category and note"
      onClose={close}
      keepOpen={isMemberChanged(payment, typed) || Boolean(elsewhere)}
      footer={
        <DrawerFooter
          formId={formId}
          error={error}
          elsewhere={elsewhere}
          busy={busy}
          onNewest={onNewest}
          onClose={close}
        />
      }
    >
      <form id={formId} ref={formRef} onSubmit={submit}>
        <fieldset className={styles.form} disabled={busy}>
          <p className={styles.text}>
            <strong>{payment.description}</strong>
            <br />
            {formatDay(payment.date)} · {formatMoney(payment.money, { signed: true })} · {payment.accountName}
            {payment.splitId && ', part of a split'}
            {payment.addedBy && (
              <>
                <br />
                Added by {payment.addedBy}
              </>
            )}
            {payment.transfer && (
              <>
                <br />
                This is a transfer between accounts, so it is in no sum of spending or income, whatever its category.
              </>
            )}
          </p>
          <div className={styles.text}>
            {/* Never one's own list instead: those categories do not fit here. */}
            <CategoryField
              ownerId={ownerId ?? 'unknown'}
              value={typed.categoryId}
              onChange={(categoryId) => act({ categoryId })}
            />
          </div>
          {noteField(
            'Note',
            typed.note,
            (note) => act({ note }),
            payment.note ? payment.noteBy : undefined,
            MOST_NOTE,
          )}
          {payment.splitId &&
            noteField(
              'Part note',
              typed.partNote,
              (partNote) => act({ partNote }),
              payment.partNote ? payment.partNoteBy : undefined,
              MOST_PART_NOTE,
            )}
        </fieldset>
      </form>
    </Sheet>
  )
}
