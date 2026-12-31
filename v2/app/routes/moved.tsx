import { Navigate, useLocation } from 'react-router'

/**
 * Where the pages Notes and Ledgers were. All they had is in Transactions, and old links still lead
 * there: that of Notes to the placeholders that the bank's record has not replaced yet.
 */
export default function Moved() {
  const { pathname } = useLocation()
  // Export is a part of the page about the whole app.
  if (pathname.startsWith('/export')) return <Navigate to="/import-export" replace />
  const isNotes = pathname.startsWith('/notes')
  return <Navigate to={isNotes ? '/transactions?notes=open' : '/transactions'} replace />
}
