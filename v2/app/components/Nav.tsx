import type { ReactNode } from 'react'
import { NavLink } from 'react-router'
import styles from './Nav.module.css'

const ITEMS: { to: string; label: string; icon: ReactNode }[] = [
  {
    to: '/budgets',
    label: 'Budgets',
    icon: (
      <>
        <path d="M20 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z" />
        <path d="M16 3H8L6 7h12l-2-4z" />
      </>
    ),
  },
  {
    to: '/cash-flow',
    label: 'Cash Flow',
    icon: <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />,
  },
  {
    to: '/transactions',
    label: 'Transactions',
    icon: (
      <>
        <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
        <rect x="9" y="3" width="6" height="4" rx="1" />
        <path d="M9 12h6M9 16h4" />
      </>
    ),
  },
  {
    to: '/notes',
    label: 'Notes',
    icon: (
      <>
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6M16 13H8M16 17H8M10 9H8" />
      </>
    ),
  },
]

export function Nav() {
  return (
    <nav className={styles.nav} aria-label="Main">
      <img className={styles.logo} src="/icons/icon-192.png" alt="eKakeibo" width="96" height="96" />
      <ul className={styles.items}>
        {ITEMS.map(({ to, label, icon }) => (
          <li key={to}>
            <NavLink to={to} className={({ isActive }) => `${styles.item} ${isActive ? styles.active : ''}`}>
              <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
                {icon}
              </svg>
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
