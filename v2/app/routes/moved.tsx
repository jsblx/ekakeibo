import { Navigate, useLocation } from 'react-router'

/**
 * Where the pages Notes and Ledgers were. All they had is in Transactions, and old links still lead
 * there: that of Notes to the placeholders that the bank's record has not replaced yet.
 */
export default function Moved() {
  const isNotes = useLocation().pathname.startsWith('/notes')
  return <Navigate to={isNotes ? '/transactions?notes=open' : '/transactions'} replace />
}
