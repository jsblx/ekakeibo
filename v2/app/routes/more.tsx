import { Link } from 'react-router'
import { Icon } from '../components/Icon.tsx'
import { MORE_ITEMS, NavIcon } from '../components/Nav.tsx'
import { PageHeader } from '../components/Page.tsx'
import { usePerson } from '../data/sharing.ts'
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
  // The frame of a phone has no room for the name, so it stands here.
  const name = usePerson().person?.name
  return (
    <>
      <PageHeader title="More" />
      <ul className={styles.list}>
        {ITEMS.map(({ to, label, icon }) => (
          <li key={to}>
            <Link to={to} className={styles.link}>
              <NavIcon>{icon}</NavIcon>
              <span className={styles.words}>
                {label}
                {to === '/sharing' && name && <small>Signed in as {name}</small>}
              </span>
              <span className={styles.arrow}>
                <Icon name="next" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  )
}
