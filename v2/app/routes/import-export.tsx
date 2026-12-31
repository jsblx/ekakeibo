import { useCallback, useEffect, useState, type ReactNode } from 'react'
import controls from '../components/Controls.module.css'
import upload from '../components/ImportReview.module.css'
import { leaves } from '../components/leave.ts'
import notice from '../components/Notice.module.css'
import { Hero, LoadState, PageHeader } from '../components/Page.tsx'
import { ProblemPopup } from '../components/ProblemPopup.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { formatDay } from '../data/dates.ts'
import { useExport } from '../data/export.ts'
import { CURRENCIES, formatMoney, type Currency } from '../data/money.ts'
import { useAccountDetails } from '../data/sharing.ts'
import {
  KINDS,
  labelOf,
  NOT_BLANK,
  type WholeFigures,
  type WholeImportCheck,
  type WholeImportResult,
} from '../data/whole-file.ts'
import { useRehearsesWholeImport, useWholeCheck, useWholeExport, useWholeImport } from '../data/whole.ts'
import styles from './import-export.module.css'

export const REHEARSAL = 'Sample books: this is a rehearsal, nothing is kept'

/** About the whole app: all books out as one file, and into a blank system. The spreadsheet of one currency is below. */
export default function ImportExport() {
  const [done, setDone] = useState('')
  const told = useCallback(() => setDone(''), [])

  return (
    <>
      <PageHeader title="Import and export" back={{ to: '/more', label: 'Back to More' }} short="All your books as one file" />
      {done && <Toast onGone={told}>{done}</Toast>}
      <ExportEverything onDone={setDone} />
      <ImportEverything onDone={setDone} />
      <Spreadsheet />
    </>
  )
}

const fades = leaves(notice.leaving)
const TOAST_MS = 8_000

/** Said over the top of the page, so that nothing below moves. It goes away by itself. */
function Toast({ onGone, children }: { onGone: () => void; children: ReactNode }) {
  useEffect(() => {
    const timer = setTimeout(onGone, TOAST_MS)
    return () => clearTimeout(timer)
  }, [onGone])
  return (
    <div className={notice.toasts} data-popup>
      <p ref={fades} className={notice.notice} role="status">
        {children}
      </p>
    </div>
  )
}

function ExportEverything({ onDone }: { onDone: (message: string) => void }) {
  const rehearses = useRehearsesWholeImport()
  const download = useWholeExport(() => onDone('Your books were downloaded as one file.'))

  return (
    <section aria-labelledby="export-everything">
      <h2 id="export-everything" className={styles.band}>
        Export everything
      </h2>
      <p className={styles.text}>
        One file with everything you own here: accounts with currency and opening balance, categories, transactions
        with their splits, notes and transfers, budgets, projects, the record of each imported bank file, category
        rules, and your groups with their members and whom you share your accounts with.
      </p>
      <p className={styles.text}>
        Not inside: anything about signing in, any password or key, net worth holdings, and what others share with
        you. Only what is yours. Anybody who has the file can read it.
      </p>
      {rehearses && (
        <p className={styles.text}>
          Sample books: the file is made of the sample books, in the same format. The holdings of net worth stay out, as in
          the real app.
        </p>
      )}
      <ProblemPopup error={download.error} />
      <div className={styles.save}>
        <button type="button" className={controls.button} disabled={download.isPending} onClick={() => download.mutate()}>
          {download.isPending ? 'Preparing…' : 'Download everything'}
        </button>
      </div>
    </section>
  )
}

function ImportEverything({ onDone }: { onDone: (message: string) => void }) {
  const rehearses = useRehearsesWholeImport()
  const check = useWholeCheck()
  const load = useWholeImport()
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [unread, setUnread] = useState('')

  async function open(chosen: File | undefined) {
    if (!chosen) return
    load.reset()
    check.reset()
    setUnread('')
    setFile(null)
    let text: string
    try {
      text = await chosen.text()
    } catch {
      setUnread('This file cannot be read.')
      return
    }
    setFile({ name: chosen.name, text })
    check.mutate(text)
  }

  const problem = unread || check.error?.message || load.error?.message
  const result = load.data
  const found = check.data

  return (
    <section aria-labelledby="import-everything">
      <h2 id="import-everything" className={styles.band}>
        Import everything
      </h2>
      {rehearses && (
        <p className={notice.notice} role="note">
          {REHEARSAL}
        </p>
      )}
      <p className={styles.text}>
        Loads such a file into blank books. Blank means: no accounts, transactions, categories, budgets or projects of
        yours. Books that are not empty are refused; nothing is merged. Each person imports their own file.
      </p>
      <p className={styles.text}>
        People named in the file who have not signed in here yet find their shared accounts when they first sign in,
        once their address is allowed. You see what the file holds first, and nothing is written until you confirm.
      </p>
      {!result && (
        <div className={styles.save}>
          <label className={`${controls.button} ${upload.file}`}>
            Choose a file
            <input
              type="file"
              aria-label="File with all books"
              accept=".json,application/json"
              disabled={load.isPending}
              onChange={(event) => {
                void open(event.target.files?.[0])
                // So that choosing the same file again is a change.
                event.target.value = ''
              }}
            />
          </label>
        </div>
      )}
      {check.isPending && <p className={styles.text}>Reading the file…</p>}
      {problem && (
        <p className={controls.error} role="alert">
          {problem}
        </p>
      )}
      {file && found && !result && (
        <Found name={file.name} check={found}>
          {found.blank && found.cannotPlace.length === 0 && (
            <div className={styles.save}>
              <button
                type="button"
                className={controls.button}
                disabled={load.isPending}
                onClick={() =>
                  load.mutate(file.text, {
                    onSuccess: () =>
                      onDone(rehearses ? 'The rehearsal went through. Nothing was kept.' : 'Everything was imported.'),
                  })
                }
              >
                {load.isPending ? 'Importing…' : 'Confirm'}
              </button>
            </div>
          )}
        </Found>
      )}
      {result && <Result result={result} rehearsed={rehearses} />}
    </section>
  )
}

const number = (count: number) => count.toLocaleString('en-CA')

/** What the file holds, before anything is written. */
function Found({ name, check, children }: { name: string; check: WholeImportCheck; children: ReactNode }) {
  const { counts, firstDate, lastDate, people } = check.summary
  return (
    <div className={styles.found} role="region" aria-label="What the file holds">
      <h3 className={styles.sub}>{name}</h3>
      <ul className={styles.plain} aria-label="Counts">
        {KINDS.filter((kind) => counts[kind] > 0).map((kind) => (
          <li key={kind}>
            {number(counts[kind])} {labelOf(kind, counts[kind])}
          </li>
        ))}
      </ul>
      <p>
        {firstDate && lastDate
          ? `Transactions from ${formatDay(firstDate)} to ${formatDay(lastDate)}.`
          : 'No transactions.'}
      </p>
      <h3 className={styles.sub}>People named</h3>
      <ul className={styles.plain} aria-label="People named">
        {people.map(({ email, name: known, exists }, index) => (
          <li key={email}>
            {known ? `${known}, ${email}` : email}
            {index === 0 ? ' (exported the file; becomes you)' : exists ? '' : ' (has not signed in here yet)'}
          </li>
        ))}
      </ul>
      {check.cannotPlace.length > 0 && (
        <>
          <h3 className={styles.sub}>Cannot be placed</h3>
          <ul className={styles.plain} aria-label="Cannot be placed">
            {check.cannotPlace.map((trouble) => (
              <li key={trouble}>{trouble}</li>
            ))}
          </ul>
          <p>Nothing can be imported while this is so.</p>
        </>
      )}
      {!check.blank && <p role="alert">{NOT_BLANK}</p>}
      {children}
    </div>
  )
}

/** The figures of the file beside those now in the books. */
function Result({ result, rehearsed }: { result: WholeImportResult; rehearsed: boolean }) {
  const { file, database } = result
  const totalOf = (figures: WholeFigures, accountId: string) =>
    figures.accountTotals.find((one) => one.accountId === accountId)
  const rows: { what: string; inFile: string; inBooks: string }[] = [
    ...KINDS.filter((kind) => file.counts[kind] > 0 || database.counts[kind] > 0).map((kind) => ({
      what: labelOf(kind, 2),
      inFile: number(file.counts[kind]),
      inBooks: number(database.counts[kind]),
    })),
    ...file.accountTotals.map((total) => {
      const loaded = totalOf(database, total.accountId)
      return {
        what: `Total of ${total.name}`,
        inFile: formatMoney({ amount: total.total, currency: total.currency }),
        inBooks: loaded ? formatMoney({ amount: loaded.total, currency: loaded.currency }) : 'missing',
      }
    }),
  ]
  return (
    <div className={styles.found} role="region" aria-label="After the import">
      <p>
        {rehearsed
          ? 'Rehearsed. The file would load as below; nothing was kept.'
          : 'Imported. The books now hold what the file holds.'}
      </p>
      <div className={styles.scroll}>
        <table className={styles.compare}>
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">In the file</th>
              <th scope="col">{rehearsed ? 'Would be in the books' : 'In the books'}</th>
              <th scope="col">Matching</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ what, inFile, inBooks }) => (
              <tr key={what}>
                <th scope="row">{what}</th>
                <td>{inFile}</td>
                <td>{inBooks}</td>
                <td>{inFile === inBooks ? 'Matches' : 'Differs'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** What the page Export offered: one spreadsheet for each currency. */
function Spreadsheet() {
  const accounts = useAccountDetails()
  const own = new Set(accounts.data?.filter((account) => account.isMine).map((account) => account.currency))

  return (
    <section aria-labelledby="spreadsheet">
      <h2 id="spreadsheet" className={styles.band}>
        Spreadsheet
      </h2>
      {accounts.data ? (
        <ExportForm first={CURRENCIES.find((code) => own.has(code)) ?? CURRENCIES[0]!} />
      ) : (
        <LoadState failed={accounts.isError} onRetry={() => void accounts.refetch()} />
      )}
      {/* Apart from the form, so that it can also be read while the accounts load or after that failed. */}
      <AboutFile />
      <p className={styles.text}>Importing bank files is now on Transactions: hold the plus there.</p>
    </section>
  )
}

/** `first` is only where the choice starts: accounts that are loaded anew leave it as it is. */
function ExportForm({ first }: { first: Currency }) {
  const [currency, setCurrency] = useState(first)
  const download = useExport()

  return (
    <>
      {/* Buttons of its own: the currency control of Page.tsx is private to it and cannot be disabled. */}
      <Hero>
        <div className={styles.currencies} role="group" aria-label="Currency">
          {CURRENCIES.map((code) => (
            <button
              key={code}
              type="button"
              aria-pressed={code === currency}
              disabled={download.isPending}
              onClick={() => {
                setCurrency(code)
                download.reset()
              }}
            >
              {code}
            </button>
          ))}
        </div>
      </Hero>
      <p className={styles.text}>
        One spreadsheet with your {currency} budgets, transactions, categories and notes. Anybody who has the file can
        read it.
      </p>
      <ProblemPopup error={download.error} />
      <div className={styles.save}>
        <button
          type="button"
          className={controls.button}
          disabled={download.isPending}
          onClick={() => download.mutate(currency)}
        >
          {download.isPending ? 'Preparing…' : `Download ${currency} file`}
        </button>
      </div>
    </>
  )
}

function AboutFile() {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button type="button" className={styles.help} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        About the file
      </button>
      {open && (
        <Sheet title="About the file" onClose={() => setOpen(false)}>
          <div className={styles.about}>
            <p>
              Download your books as one spreadsheet file (.xlsx) with the tabs BudgetItemized, Itemization, Categories
              and Notes, and the column names of the Google Sheet. To open it in Google Sheets, upload it to Google
              Drive or use File, then Import. Nothing has to be set up.
            </p>
            <p>
              A file holds one currency, so that no formula adds up different ones. It has what is yours, not what
              others share with you. Budget figures are as of today.
            </p>
            <button type="button" className={controls.button} onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </Sheet>
      )}
    </>
  )
}
