import { useDeferredValue, useId, useState, type ReactNode } from 'react'
import styles from './Controls.module.css'

/** The text of a search field, and the value to search with, which may lag behind while typing. */
export function useSearch() {
  const [text, setText] = useState('')
  return { text, setText, search: useDeferredValue(text.trim()) }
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

/** A choice between two: both are seen side by side, and one tap changes it. */
export function ToggleField<Value extends string>({
  label,
  value,
  onChange,
  options,
  bare = false,
}: {
  label: string
  value: Value
  onChange: (value: Value) => void
  options: readonly [readonly [Value, string], readonly [Value, string]]
  /** Without the label above it, which is then only read out. */
  bare?: boolean
}) {
  const name = useId()
  return (
    <div className={`${styles.field} ${bare ? styles.bare : ''}`} role="radiogroup" aria-label={label}>
      {!bare && <span aria-hidden="true">{label}</span>}
      <span className={styles.segments}>
        {options.map(([one, text]) => (
          <label key={one} className={styles.segment}>
            <input type="radio" name={name} value={one} checked={one === value} onChange={() => onChange(one)} />
            <span>{text}</span>
          </label>
        ))}
      </span>
    </div>
  )
}

export function TickField({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className={styles.tick}>
      <input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  )
}

export function EditIcon() {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </svg>
  )
}
