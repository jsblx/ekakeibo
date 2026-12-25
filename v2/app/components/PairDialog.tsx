import { useState } from 'react'
import { formatDay } from '../data/dates.ts'
import { formatMoney } from '../data/money.ts'
import { useAccounts } from '../data/queries.ts'
import { useTransferCandidates } from '../data/transfers.ts'
import type { Transaction } from '../data/types.ts'
import { SelectField } from './Controls.tsx'
import { RecordDialog } from './Fields.tsx'
import styles from './TransferDialogs.module.css'

/** Chooses the other side of a transfer among what is on the other accounts of one's own. */
export function PairDialog({ transaction, onClose }: { transaction: Transaction; onClose: () => void }) {
  const accounts = useAccounts()
  const others = accounts.data?.filter((account) => account.isMine && account.id !== transaction.accountId) ?? []
  const [accountId, setAccountId] = useState('')
  const candidates = useTransferCandidates(transaction.id, accountId)
  const [chosen, setChosen] = useState('')
  const found = candidates.data ?? []
  const other = found.find((side) => side.id === chosen)

  return (
    <RecordDialog
      title="Pair as transfer"
      action="Pair"
      read={() =>
        other
          ? { method: 'PUT', path: `transactions/${transaction.id}/transfer`, body: { transactionId: other.id } }
          : 'Choose the other side.'
      }
      onClose={onClose}
    >
      <p>
        <strong>{transaction.description}</strong>
        <br />
        {formatDay(transaction.date)} · {formatMoney(transaction.money, { signed: true })} · {transaction.accountName}
      </p>
      <p className={styles.note}>
        A transfer moves money between your own accounts. It then counts neither as spending nor as income.
      </p>
      <SelectField
        label="Other account"
        value={accountId}
        onChange={(value) => {
          setAccountId(value)
          setChosen('')
        }}
      >
        <option value="">Any account</option>
        {others.map(({ id, name, currency }) => (
          <option key={id} value={id}>
            {name} ({currency})
          </option>
        ))}
      </SelectField>
      {found.length > 0 ? (
        <SelectField label="Other side" value={other?.id ?? ''} onChange={setChosen}>
          <option value="">Choose…</option>
          {found.map((side) => (
            <option key={side.id} value={side.id}>
              {formatDay(side.date)} · {side.accountName} · {formatMoney(side.money, { signed: true })} ·{' '}
              {side.description}
            </option>
          ))}
        </SelectField>
      ) : (
        <p role="status">
          {candidates.isError
            ? 'The other transactions could not be loaded.'
            : candidates.data
              ? 'Nothing fits. The other side has to be there already: on another account, within 14 days, with money going the other way, and in the same currency the same amount.'
              : 'Looking…'}
        </p>
      )}
    </RecordDialog>
  )
}
