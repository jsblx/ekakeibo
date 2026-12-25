import { formatDay } from '../data/dates.ts'
import type { Transaction } from '../data/types.ts'
import { EditIcon } from './Controls.tsx'
import controls from './Controls.module.css'
import type { Column } from './DataList.tsx'

/** Opens the transaction; on somebody else's account, only to set its category. */
export function editColumn(onEdit: (transaction: Transaction) => void): Column<Transaction> {
  return {
    header: 'Actions',
    hideHeader: true,
    width: '44px',
    phone: 'action',
    cell: (t) => (
      <button
        type="button"
        className={controls.iconButton}
        aria-label={`${t.isMine ? 'Edit' : 'Set category of'} ${t.description}, ${formatDay(t.date)}`}
        onClick={() => onEdit(t)}
      >
        <EditIcon />
      </button>
    ),
  }
}
