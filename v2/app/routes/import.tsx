import { useIsMutating } from '@tanstack/react-query'
import { useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { SelectField, TickField, Toolbar } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, ON_WIDE_SCREENS, toEntries, type Column, type RowDetails } from '../components/DataList.tsx'
import { ImportReview } from '../components/ImportReview.tsx'
import styles from '../components/ImportReview.module.css'
import form from '../components/NoteDialogs.module.css'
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

function Steps({ step }: { step: 1 | 2 | 3 }) {
  return (
    <ol className={styles.steps} aria-label="Steps of an import">
      {STEPS.map((name, index) => (
        <li key={name} className={index + 1 === step ? styles.current : undefined} aria-current={index + 1 === step ? 'step' : undefined}>
          <span className={styles.number}>{index + 1}</span>
          {name}
        </li>
      ))}
    </ol>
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
  // A file is chosen and checked on a bigger screen. One that is open already stays open on a phone.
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
    <p className={styles.text}>
      No bank file at hand?{' '}
      <button type="button" className={controls.quietButton} onClick={openSample}>
        Try a made-up file
      </button>
    </p>
  )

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
        back={phone ? { to: '/more', label: 'Back to More' } : undefined}
        short={phone && !file ? 'On a bigger screen' : undefined}
        actions={
          phone ? undefined : (
            <Link to="/category-rules" className={headerLink}>
              Category rules
            </Link>
          )
        }
      />
      {phone && !file ? (
        <PhoneImport problem={problem} saved={saved} sampleButton={sampleButton} />
      ) : !mine ? (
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
          {!file && (
            <>
              <Steps step={1} />
              <p className={styles.text}>
                Download a CSV file from your bank and choose it here. Its rows are then compared with what is on the
                account, and you confirm before anything is saved. The file itself is not kept.
              </p>
            </>
          )}
          <Toolbar>
            <SelectField label="Into account" value={account.id} onChange={(id) => !saving && setAccountId(id)}>
              {mine.map(({ id, name, currency }) => (
                <option key={id} value={id}>
                  {name} ({currency})
                </option>
              ))}
            </SelectField>
            {!file && (
              <label className={controls.field}>
                CSV file from your bank
                <input
                  className={`${controls.input} ${styles.file}`}
                  type="file"
                  accept=".csv,.txt,.tsv,text/csv,text/plain"
                  onChange={(event) => {
                    void open(event.target.files?.[0])
                    // So that choosing the same file again is a change.
                    event.target.value = ''
                  }}
                />
              </label>
            )}
          </Toolbar>
          {!file && sampleButton}
          {problem && (
            <p className={`${controls.error} ${styles.text}`} role="alert">
              {problem}
            </p>
          )}
          {file ? (
            <FileReview
              key={file.number}
              account={account}
              file={file}
              saving={saving}
              // A phone has no place to choose another one.
              closeLabel={phone ? 'Close' : 'Choose another file'}
              onClose={close}
            />
          ) : (
            <>
              <SavedNotice message={saved} />
              <EarlierImports onUndo={setUndoing} />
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

function PhoneImport({ problem, saved, sampleButton }: { problem: string; saved: string; sampleButton: ReactNode }) {
  return (
    <>
      <p className={`${styles.text} ${styles.after}`}>
        <strong>Open eKakeibo on a computer to import a bank file.</strong> You check every row before it is saved, and
        that needs the width.
      </p>
      {sampleButton && <Steps step={1} />}
      {sampleButton}
      {problem && (
        <p className={`${controls.error} ${styles.text}`} role="alert">
          {problem}
        </p>
      )}
      <SavedNotice message={saved} />
      <EarlierImports />
    </>
  )
}

function SavedNotice({ message }: { message: string }) {
  if (!message) return null
  return (
    <div className={notice.notice} role="status">
      <p>{message}</p>
      <Link to="/transactions" className={`${controls.quietButton} ${form.link}`}>
        See transactions
      </Link>
    </div>
  )
}

function FileReview({
  account,
  file,
  saving,
  closeLabel,
  onClose,
}: {
  account: AccountDetails
  file: OpenFile
  saving: boolean
  closeLabel: string
  onClose: (message?: string) => void
}) {
  const [dateOrder, setDateOrder] = useState<DateOrder>()
  const [swap, setSwap] = useState(false)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const read = useMemo(
    () => readBankFile(file.text, { currency: account.currency, dateOrder, swap }),
    [file, account.currency, dateOrder, swap],
  )
  const closeButton = (
    <button type="button" className={controls.quietButton} onClick={() => onClose()}>
      {closeLabel}
    </button>
  )

  if (read.status === 'unreadable') {
    return (
      <>
        <Steps step={1} />
        <p className={`${controls.error} ${styles.text}`} role="alert">
          {file.name}: {read.reason}
        </p>
        {closeButton}
      </>
    )
  }
  if (read.status === 'ambiguous') {
    return (
      <>
        <Steps step={1} />
        <Toolbar>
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
        </Toolbar>
        {closeButton}
      </>
    )
  }

  const { rows, problems, format } = read
  if (rows.length > MOST_ROWS) {
    return (
      <>
        <Steps step={1} />
        <p className={`${controls.error} ${styles.text}`} role="alert">
          This file has {rows.length.toLocaleString('en-CA')} rows. At most {MOST_ROWS.toLocaleString('en-CA')} can be
          imported at once. Export fewer months.
        </p>
        {closeButton}
      </>
    )
  }
  const fileKey = `${file.number} ${dateOrder ?? ''} ${swap}`
  const staged = `${rows.length.toLocaleString('en-CA')} ${rows.length === 1 ? 'row' : 'rows'} staged`
  return (
    <>
      <Steps step={step} />
      <p className={styles.text}>
        {file.name}: {staged}, read as: {format}.{step === 1 && ' Nothing is saved yet.'}
      </p>
      {step === 1 && problems.length > 0 && (
        <div className={notice.notice} role="status">
          <div>
            <strong>
              {problems.length === 1 ? '1 line is' : `${problems.length.toLocaleString('en-CA')} lines are`} left out:
            </strong>
            <ul className={styles.problems}>
              {problems.slice(0, 5).map(({ line, reason }) => (
                <li key={line}>
                  Line {line}: {reason}
                </li>
              ))}
              {problems.length > 5 && <li>and {(problems.length - 5).toLocaleString('en-CA')} more</li>}
            </ul>
          </div>
        </div>
      )}
      {step < 3 && (
        <Toolbar>
          <TickField label="Swap in and out: this file shows what was spent as a plus" value={swap} onChange={(on) => !saving && setSwap(on)} />
        </Toolbar>
      )}
      {step === 1 ? (
        <div className={`${form.actions} ${styles.text}`}>
          {closeButton}
          <button type="button" className={controls.button} disabled={rows.length === 0} onClick={() => setStep(2)}>
            Detect duplicates
          </button>
        </div>
      ) : (
        // Read in another way or for another account, it is another review.
        <ImportReview
          key={`${account.id} ${fileKey}`}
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

/** Without `onUndo`, as on a phone, they are only for looking at: undoing one is for a bigger screen. */
function EarlierImports({ onUndo }: { onUndo?: (saved: SavedImport) => void }) {
  const query = useImports()
  const navigate = useNavigate()
  const columns = useMemo(
    (): Column<SavedImport>[] =>
      !onUndo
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
    [onUndo],
  )
  const rowOf = (saved: SavedImport): RowDetails => {
    const see = { label: 'See transactions', onSelect: () => void navigate('/transactions') }
    if (onUndo) {
      return {
        name: saved.fileName,
        actions: [see, { label: 'Undo import…', danger: true, onSelect: () => onUndo(saved) }],
      }
    }
    return {
      name: saved.fileName,
      about: `${saved.transactions.toLocaleString('en-CA')} ${saved.transactions === 1 ? 'line' : 'lines'}`,
      facts: [['Undo', 'on a bigger screen']],
      actions: [see],
    }
  }
  const shared = { label: 'Earlier imports', columns, emptyText: 'Nothing imported yet.', rowOf }
  return (
    <>
      <h2 className={styles.heading}>Earlier imports</h2>
      {!query.data ? (
        <LoadState failed={query.isError} onRetry={() => void query.refetch()} />
      ) : onUndo ? (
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
