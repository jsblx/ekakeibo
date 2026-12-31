import { useIsMutating } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { SelectField, TickField } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, ON_WIDE_SCREENS, toEntries, type Column, type RowDetails } from '../components/DataList.tsx'
import { ImportReview } from '../components/ImportReview.tsx'
import styles from '../components/ImportReview.module.css'
import form from '../components/forms.module.css'
import { leaves } from '../components/leave.ts'
import notice from '../components/Notice.module.css'
import { headerLink, LoadState, PageHeader } from '../components/Page.tsx'
import { PagedList, useNextPage } from '../components/PagedList.tsx'
import list from '../components/PagedList.module.css'
import { ConfirmDialog } from '../components/SharingDialogs.tsx'
import { useIsPhone } from '../components/useIsPhone.ts'
import { decodeText } from '../data/bank-files/csv.ts'
import type { DateOrder } from '../data/bank-files/formats.ts'
import { readBankFile } from '../data/bank-files/read.ts'
import { formatDay, today } from '../data/dates.ts'
import { MOST_ROWS, type SavedImport } from '../data/import-types.ts'
import { useImports } from '../data/imports.ts'
import type { AccountDetails } from '../data/sharing-types.ts'
import { useSource } from '../data/queries.ts'
import { useAccountDetails } from '../data/sharing.ts'

/** Far more than so many rows need. A larger one is something else, like a video. */
const LARGEST_FILE = 5 * 1024 * 1024

/** Import: read and staged in the browser. Detect and flag: compared with the account and itself. Confirm: saved. */
const STEPS = ['Import', 'Detect and flag', 'Confirm']

type Step = 1 | 2 | 3

/** The step that is shown is marked. With `onStep`, the steps before it are buttons that lead back. */
function Steps({ step, onStep }: { step: Step; onStep?: (step: Step) => void }) {
  return (
    <ol className={styles.steps} aria-label="Steps of an import">
      {STEPS.map((name, index) => {
        const number = (index + 1) as Step
        const inner = (
          <>
            <span className={styles.number}>{number}</span>
            {name}
          </>
        )
        return (
          <li
            key={name}
            className={number === step ? styles.current : undefined}
            aria-current={number === step ? 'step' : undefined}
          >
            {onStep && number < step ? (
              <button type="button" className={styles.stepBack} aria-label={`Back to step ${number}: ${name}`} onClick={() => onStep(number)}>
                {inner}
              </button>
            ) : (
              inner
            )}
          </li>
        )
      })}
    </ol>
  )
}

const fades = leaves(notice.leaving)
const TOAST_MS = 8_000

/** Said over the top of the page, so that nothing below moves. It goes away by itself. */
function Toast({ role = 'status', onGone, children }: { role?: 'status' | 'alert'; onGone: () => void; children: ReactNode }) {
  useEffect(() => {
    const timer = setTimeout(onGone, TOAST_MS)
    return () => clearTimeout(timer)
  }, [onGone])
  return (
    <div className={notice.toasts} data-popup>
      <div ref={fades} className={notice.notice} role={role}>
        {children}
      </div>
    </div>
  )
}

interface OpenFile {
  /** Counts the files that were opened, so that the same one can be opened again. */
  number: number
  name: string
  text: string
}

export default function Import() {
  const accounts = useAccountDetails()
  const mine = accounts.data?.filter((account) => account.isMine)
  const [chosenAccount, setAccountId] = useState('')
  const account = mine?.find(({ id }) => id === chosenAccount) ?? mine?.[0]
  const [file, setFile] = useState<OpenFile | null>(null)
  const [problem, setProblem] = useState('')
  const [saved, setSaved] = useState('')
  const opened = useRef(0)
  const [undoing, setUndoing] = useState<SavedImport | null>(null)
  // A phone has the whole page too. Only its header and the list of earlier imports differ.
  const phone = useIsPhone()
  // What is being saved must stay on the screen until it is known how that went.
  const saving = useIsMutating() > 0
  // Only the sample data has a made-up file to offer.
  const sample = useSource().sampleBankFile

  function openSample() {
    const made = sample!()
    setAccountId(made.accountId)
    setSaved('')
    setProblem('')
    setFile({ number: ++opened.current, name: made.fileName, text: made.text })
  }
  const sampleButton = sample && (
    <div className={styles.sample}>
      <p>No bank file at hand?</p>
      <button type="button" className={controls.quietButton} onClick={openSample}>
        Try a made-up file
      </button>
    </div>
  )
  const forget = useCallback(() => setProblem(''), [])
  const told = useCallback(() => setSaved(''), [])

  async function open(chosen: File | undefined) {
    if (!chosen) return
    const number = ++opened.current
    setFile(null)
    setSaved('')
    setProblem('')
    if (chosen.size > LARGEST_FILE) {
      setProblem('This file is too large. Export fewer months at once.')
      return
    }
    try {
      const text = decodeText(new Uint8Array(await chosen.arrayBuffer()))
      // Another one may have been chosen while this one was read.
      if (number === opened.current) setFile({ number, name: chosen.name, text })
    } catch {
      if (number === opened.current) setProblem('The file could not be opened. Choose it again.')
    }
  }

  function close(message = '') {
    setFile(null)
    setSaved(message)
  }

  return (
    <>
      <PageHeader
        title="Import"
        back={phone ? { to: '/transactions', label: 'Back to Transactions' } : undefined}
        actions={
          phone ? undefined : (
            <Link to="/category-rules" className={headerLink}>
              Category rules
            </Link>
          )
        }
      />
      {!mine ? (
        <LoadState failed={accounts.isError} onRetry={() => void accounts.refetch()} />
      ) : !account ? (
        <div className={notice.notice}>
          <p>A bank file belongs to an account, and you have none yet.</p>
          <Link to="/sharing" className={`${controls.button} ${form.link}`}>
            Go to accounts
          </Link>
        </div>
      ) : (
        <>
          {problem && (
            <Toast role="alert" onGone={forget}>
              <p>{problem}</p>
            </Toast>
          )}
          {file ? (
            <FileReview
              key={file.number}
              account={account}
              accountField={accountField(mine, account, (id) => !saving && setAccountId(id))}
              file={file}
              saving={saving}
              onClose={close}
            />
          ) : (
            <>
              <Steps step={1} />
              <p className={styles.text}>
                Download a CSV file from your bank and choose it here. Its rows are then compared with what is on the
                account, and you confirm before anything is saved. The file itself is not kept.
              </p>
              <div className={styles.fields}>
                {accountField(mine, account, setAccountId)}
                <div className={controls.field}>
                  <span aria-hidden="true">CSV file from your bank</span>
                  {/* The browser's own field lies unseen over the whole button, so a tap anywhere opens it. */}
                  <label className={`${controls.button} ${styles.file}`}>
                    Choose a file
                    <input
                      type="file"
                      aria-label="CSV file from your bank"
                      accept=".csv,.txt,.tsv,text/csv,text/plain"
                      onChange={(event) => {
                        void open(event.target.files?.[0])
                        // So that choosing the same file again is a change.
                        event.target.value = ''
                      }}
                    />
                  </label>
                </div>
              </div>
              {sampleButton}
              {saved && (
                <Toast onGone={told}>
                  <p>{saved}</p>
                  <Link to="/transactions" className={`${controls.quietButton} ${form.link}`}>
                    See transactions
                  </Link>
                </Toast>
              )}
              <EarlierImports phone={phone} onUndo={setUndoing} />
            </>
          )}
        </>
      )}
      {/* Asked here, so that the question stays when the width changes. */}
      {undoing && (
        <ConfirmDialog
          title="Undo import?"
          text={`${undoing.fileName}: ${undoing.transactions.toLocaleString('en-CA')} ${undoing.transactions === 1 ? 'transaction is' : 'transactions are'} deleted, also what you changed in them since. Everything else stays. This cannot be undone, but you can import the file again.`}
          action="Undo import"
          change={{ method: 'DELETE', path: `imports/${undoing.id}` }}
          onClose={() => setUndoing(null)}
        />
      )}
    </>
  )
}

function accountField(mine: AccountDetails[], account: AccountDetails, onChange: (id: string) => void) {
  return (
    <SelectField label="Into account" value={account.id} onChange={onChange}>
      {mine.map(({ id, name, currency }) => (
        <option key={id} value={id}>
          {name} ({currency})
        </option>
      ))}
    </SelectField>
  )
}

function FileReview({
  account,
  accountField,
  file,
  saving,
  onClose,
}: {
  account: AccountDetails
  accountField: ReactNode
  file: OpenFile
  saving: boolean
  onClose: (message?: string) => void
}) {
  const [dateOrder, setDateOrder] = useState<DateOrder>()
  const [swap, setSwap] = useState(false)
  const [step, setStep] = useState<Step>(1)
  // Once the rows were compared, the review stays while step 1 is looked at again, with every choice.
  const [reviewed, setReviewed] = useState('')
  const [leftOutTold, setLeftOutTold] = useState(false)
  const toldLeftOut = useCallback(() => setLeftOutTold(true), [])
  const read = useMemo(
    () => readBankFile(file.text, { currency: account.currency, dateOrder, swap }),
    [file, account.currency, dateOrder, swap],
  )
  const closeButton = (
    <button type="button" className={controls.quietButton} onClick={() => onClose()}>
      Choose another file
    </button>
  )

  if (read.status === 'unreadable') {
    return (
      <>
        <Steps step={1} />
        <div className={styles.state} role="alert">
          <p className={controls.error}>
            {file.name}: {read.reason}
          </p>
          <p>Nothing was staged or saved.</p>
        </div>
        <div className={styles.bar}>{closeButton}</div>
      </>
    )
  }
  if (read.status === 'ambiguous') {
    return (
      <>
        <Steps step={1} />
        <p className={styles.text}>{file.name}: one more thing is needed before its rows can be staged.</p>
        <div className={styles.fields}>
          <SelectField
            label={`Which day is ${read.example} in this file?`}
            value=""
            onChange={(value) => setDateOrder(value as DateOrder)}
          >
            <option value="">Choose…</option>
            {read.readings.map(({ order, date }) => (
              <option key={order} value={order}>
                {formatDay(date)}
              </option>
            ))}
          </SelectField>
        </div>
        <div className={styles.bar}>{closeButton}</div>
      </>
    )
  }

  const { rows, problems, format } = read
  if (rows.length > MOST_ROWS) {
    return (
      <>
        <Steps step={1} />
        <div className={styles.state} role="alert">
          <p className={controls.error}>
            This file has {rows.length.toLocaleString('en-CA')} rows. At most {MOST_ROWS.toLocaleString('en-CA')} can be
            imported at once. Export fewer months.
          </p>
        </div>
        <div className={styles.bar}>{closeButton}</div>
      </>
    )
  }
  const fileKey = `${file.number} ${dateOrder ?? ''} ${swap}`
  // Read in another way or for another account, it is another review.
  const reviewKey = `${account.id} ${fileKey}`
  const staged = `${rows.length.toLocaleString('en-CA')} ${rows.length === 1 ? 'row' : 'rows'} staged`
  const leftOut = problems.length === 1 ? '1 line is' : `${problems.length.toLocaleString('en-CA')} lines are`
  return (
    <>
      <Steps step={step} onStep={saving ? undefined : setStep} />
      {step === 1 ? (
        <>
          <p className={`${styles.text} ${styles.fileLine}`}>
            {file.name}: {staged}, read as: {format}.{problems.length > 0 && ` ${leftOut} left out.`} Nothing is saved yet.
          </p>
          {problems.length > 0 && !leftOutTold && (
            <Toast onGone={toldLeftOut}>
              <div>
                <strong>{leftOut} left out:</strong>
                <ul className={styles.problems}>
                  {problems.slice(0, 5).map(({ line, reason }) => (
                    <li key={line}>
                      Line {line}: {reason}
                    </li>
                  ))}
                  {problems.length > 5 && <li>and {(problems.length - 5).toLocaleString('en-CA')} more</li>}
                </ul>
              </div>
            </Toast>
          )}
          <div className={styles.fields}>
            {accountField}
            <TickField
              label="Swap in and out: this file shows what was spent as a plus"
              value={swap}
              onChange={(on) => !saving && setSwap(on)}
            />
          </div>
          {rows.length === 0 && (
            <p className={styles.state} role="status">
              No row of this file can be imported.
            </p>
          )}
          <div className={styles.bar}>
            {closeButton}
            <button
              type="button"
              className={controls.button}
              disabled={rows.length === 0}
              onClick={() => {
                setReviewed(reviewKey)
                setStep(2)
              }}
            >
              Detect duplicates
            </button>
          </div>
        </>
      ) : (
        <p className={`${styles.text} ${styles.fileLine}`}>
          {file.name}, {staged}, into {account.name}.
        </p>
      )}
      {(step > 1 || reviewed === reviewKey) && (
        <ImportReview
          key={reviewKey}
          account={account}
          fileName={file.name.replace(/\p{Cc}/gu, ' ').trim().slice(0, 200) || 'Bank file'}
          fileKey={fileKey}
          rows={rows}
          step={step}
          onStep={setStep}
          onSaved={onClose}
          onClose={() => onClose()}
        />
      )}
    </>
  )
}

const PHONE_COLUMNS: Column<SavedImport>[] = [
  { header: 'File', width: 'minmax(0, 1fr)', phone: 'title', cell: (saved) => saved.fileName },
  {
    header: 'Saved',
    width: '270px',
    phone: 'detail',
    cell: (saved) => `${formatDay(today(new Date(saved.savedAt)))}, ${saved.accountName}`,
  },
  {
    header: 'Lines',
    width: '110px',
    phone: 'value',
    end: true,
    cell: (saved) => (
      <>
        {saved.transactions.toLocaleString('en-CA')}{' '}
        <span className={list.small}>{saved.transactions === 1 ? 'line' : 'lines'}</span>
      </>
    ),
  },
]

/** On a phone an earlier import is listed and leads to its transactions; it is undone on a wide screen. */
function EarlierImports({ phone, onUndo }: { phone: boolean; onUndo: (saved: SavedImport) => void }) {
  const query = useImports()
  const navigate = useNavigate()
  const columns = useMemo(
    (): Column<SavedImport>[] =>
      phone
        ? PHONE_COLUMNS
        : [
            { header: 'File', width: 'minmax(0, 1.6fr)', phone: 'title', cell: (saved) => saved.fileName },
            {
              header: 'Saved',
              width: '90px',
              phone: 'detail',
              cell: (saved) => formatDay(today(new Date(saved.savedAt))),
            },
            { header: 'Account', width: 'minmax(0, 1fr)', phone: 'detail', cell: (saved) => saved.accountName },
            {
              header: 'Transactions',
              width: '90px',
              phone: 'value',
              end: true,
              cell: (saved) => (
                <>
                  {saved.transactions.toLocaleString('en-CA')}{' '}
                  <span className={list.small}>{saved.transactions === 1 ? 'transaction' : 'transactions'}</span>
                </>
              ),
            },
            {
              header: 'Actions',
              hideHeader: true,
              width: '72px',
              phone: 'action',
              cell: (saved) => (
                <button
                  type="button"
                  className={controls.quietButton}
                  aria-label={`Undo import of ${saved.fileName}`}
                  onClick={() => onUndo(saved)}
                >
                  Undo
                </button>
              ),
            },
          ],
    [phone, onUndo],
  )
  const rowOf = (saved: SavedImport): RowDetails => {
    return {
      name: saved.fileName,
      about: phone
        ? `${saved.transactions.toLocaleString('en-CA')} ${saved.transactions === 1 ? 'line' : 'lines'}`
        : undefined,
      actions: [
        { label: 'See transactions', onSelect: () => void navigate('/transactions') },
        // Undoing deletes transactions: it stays on the wide screen.
        ...(phone ? [] : [{ label: 'Undo import…', danger: true, onSelect: () => onUndo(saved) }]),
      ],
    }
  }
  const shared = { label: 'Earlier imports', columns, emptyText: 'Nothing imported yet.', rowOf }
  return (
    <>
      <h2 className={styles.heading}>Earlier imports</h2>
      {!query.data ? (
        <LoadState failed={query.isError} onRetry={() => void query.refetch()} />
      ) : !phone ? (
        <PagedList {...shared} noun={['import', 'imports']} query={query} tableFrom={ON_WIDE_SCREENS} />
      ) : (
        // As the design shows it on a phone: no number of records over the list.
        <UncountedImports {...shared} query={query} />
      )}
    </>
  )
}

function UncountedImports({
  query,
  ...rest
}: Pick<ComponentProps<typeof DataList<SavedImport>>, 'label' | 'columns' | 'emptyText' | 'rowOf'> & {
  query: ReturnType<typeof useImports>
}) {
  const entries = useMemo(() => toEntries(query.data?.pages.flatMap((page) => page.items) ?? []), [query.data])
  const { onEndReached, failed } = useNextPage(query)
  return (
    <>
      <DataList {...rest} entries={entries} onEndReached={onEndReached} />
      {failed}
    </>
  )
}
