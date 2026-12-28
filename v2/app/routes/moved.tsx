import { Navigate } from 'react-router'

/** Where the pages Notes and Ledgers were. All they had is in Transactions, and old links still lead there. */
export default function Moved() {
  return <Navigate to="/transactions" replace />
}
