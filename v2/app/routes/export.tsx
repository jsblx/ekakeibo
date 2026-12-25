import { useState } from 'react'
import { SelectField, Toolbar } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { LoadState, PageHeader, Problem } from '../components/Page.tsx'
import { useExport } from '../data/export.ts'
import { CURRENCIES, type Currency } from '../data/money.ts'
import { useAccountDetails } from '../data/sharing.ts'
import styles from './export.module.css'

export default function Export() {
  const accounts = useAccountDetails()
  const download = useExport()
  const [chosen, setChosen] = useState<Currency | null>(null)

  const own = new Set(accounts.data?.filter((account) => account.isMine).map((account) => account.currency))
  const currency = chosen ?? CURRENCIES.find((code) => own.has(code)) ?? CURRENCIES[0]!

  return (
    <>
      <PageHeader title="Export" />
      <div className={styles.text}>
        <p>
          Download your books as one spreadsheet file (.xlsx) with the tabs BudgetItemized, Itemization, Categories and
          Notes, and the column names of the Google Sheet. To open it in Google Sheets, upload it to Google Drive or use
          File, then Import. Nothing has to be set up.
        </p>
        <p>
          A file holds one currency, so that no formula adds up different ones. It has what is yours, not what others
          share with you. Budget figures are as of today.
        </p>
        <p>Anybody who has the file can read it.</p>
      </div>
      {accounts.data ? (
        <>
          <div className={styles.choice}>
            <Toolbar>
              <SelectField
                label="Currency"
                value={currency}
                onChange={(value) => {
                  setChosen(value)
                  download.reset()
                }}
              >
                {CURRENCIES.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </SelectField>
            </Toolbar>
          </div>
          <Problem error={download.error} />
          <button
            type="button"
            className={controls.button}
            disabled={download.isPending}
            onClick={() => download.mutate(currency)}
          >
            {download.isPending ? 'Preparing…' : `Download ${currency} file`}
          </button>
        </>
      ) : (
        <LoadState failed={accounts.isError} onRetry={() => void accounts.refetch()} />
      )}
    </>
  )
}
