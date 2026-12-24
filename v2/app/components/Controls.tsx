import { useDeferredValue, useState, type ReactNode } from 'react'
import styles from './Controls.module.css'

/** The text of a search field, and the value to search with, which may lag behind while typing. */
export function useSearch() {
  const [text, setText] = useState('')
  return { text, setText, search: useDeferredValue(text.trim()) }
}

export function Toolbar({ children }: { children: ReactNode }) {
  return <div className={styles.toolbar}>{children}</div>
}

export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className={styles.field}>
      {label}
      <input className={styles.input} type="search" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}

export function SelectField({
  label,
  value,
  onChange,
  children,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  return (
    <label className={styles.field}>
      {label}
      <select className={styles.input} value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
    </label>
  )
}
