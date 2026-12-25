import { Link } from 'react-router'
import { MORE_ITEMS, NavIcon } from '../components/Nav.tsx'
import { PageHeader } from '../components/Page.tsx'
import styles from './more.module.css'

const ITEMS = [
  ...MORE_ITEMS,
  {
    to: '/sharing',
    label: 'Accounts and sharing',
    icon: <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 7M22 21a7 7 0 0 0-4-6" />,
  },
]

/** What the bar at the bottom of a phone has no room for. */
export default function More() {
  return (
    <>
      <PageHeader title="More" />
      <ul className={styles.list}>
        {ITEMS.map(({ to, label, icon }) => (
          <li key={to}>
            <Link to={to} className={styles.link}>
              <NavIcon>{icon}</NavIcon>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
