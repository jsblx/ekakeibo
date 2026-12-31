import { useState } from 'react'
import controls from '../components/Controls.module.css'
import { Hero, LoadState, PageHeader } from '../components/Page.tsx'
import { ProblemPopup } from '../components/ProblemPopup.tsx'
import { Sheet } from '../components/Sheet.tsx'
import { useExport } from '../data/export.ts'
import { CURRENCIES, type Currency } from '../data/money.ts'
import { useAccountDetails } from '../data/sharing.ts'
import styles from './export.module.css'

export default function Export() {
  const accounts = useAccountDetails()
  const own = new Set(accounts.data?.filter((account) => account.isMine).map((account) => account.currency))

  return (
    <>
      <PageHeader title="Export" back={{ to: '/more', label: 'Back to More' }} short="Spreadsheet" />
      {accounts.data ? (
        <ExportForm first={CURRENCIES.find((code) => own.has(code)) ?? CURRENCIES[0]!} />
      ) : (
        <LoadState failed={accounts.isError} onRetry={() => void accounts.refetch()} />
      )}
      {/* Apart from the form, so that it can also be read while the accounts load or after that failed. */}
      <AboutFile />
    </>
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
