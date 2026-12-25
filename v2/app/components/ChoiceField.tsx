import { useDeferredValue, useRef, useState } from 'react'
import controls from './Controls.module.css'
import styles from './ChoiceField.module.css'
import { Dialog } from './Dialog.tsx'
import form from './NoteDialogs.module.css'
import { useFrameVirtualizer } from './useFrameVirtualizer.ts'

export interface Choice {
  id: string
  label: string
}

interface Props {
  /** What is chosen, in the singular: "Account". */
  label: string
  /** For when nothing is ticked: "All accounts". */
  allLabel: string
  choices: Choice[]
  selected: string[]
  onChange: (selected: string[]) => void
}

const ROW_HEIGHT = 44

/** A filter that takes several values. Nothing ticked means everything. */
export function ChoiceField({ label, allLabel, choices, selected, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const first = choices.find((choice) => choice.id === selected[0])
  const text =
    selected.length === 0 ? allLabel : selected.length === 1 && first ? first.label : `${selected.length} chosen`
  return (
    <div className={controls.field}>
      <span aria-hidden="true">{label}</span>
      <button
        type="button"
        className={`${controls.input} ${controls.choice} ${selected.length ? controls.chosen : ''}`}
        aria-haspopup="dialog"
        aria-label={`${label}: ${text}`}
        onClick={() => setOpen(true)}
      >
        {text}
      </button>
      {open && (
        <Dialog title={label} onClose={() => setOpen(false)}>
          <div className={form.form}>
            <ChoiceList choices={choices} selected={selected} onChange={onChange} />
            <div className={form.actions}>
              <button
                type="button"
                className={controls.quietButton}
                disabled={selected.length === 0}
                onClick={() => onChange([])}
              >
                Clear
              </button>
              <button type="button" className={controls.button} onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  )
}

function ChoiceList({ choices, selected, onChange }: Pick<Props, 'choices' | 'selected' | 'onChange'>) {
  const scroller = useRef<HTMLDivElement>(null)
  const [text, setText] = useState('')
  const search = useDeferredValue(text.trim().toLowerCase())
  const found = choices.filter((choice) => choice.label.toLowerCase().includes(search))
  const visible = useFrameVirtualizer({
    count: found.length,
    frame: scroller,
    rowHeight: ROW_HEIGHT,
    keyOf: (index) => found[index]?.id,
  })
  const ticked = new Set(selected)

  return (
    <>
      {choices.length > 10 && (
        <label className={controls.field}>
          Find
          <input className={controls.input} type="search" value={text} onChange={(event) => setText(event.target.value)} />
        </label>
      )}
      {found.length === 0 && <p>Nothing to choose from.</p>}
      <div ref={scroller} className={styles.list}>
        <div className={styles.all} style={{ height: visible.height }}>
          {visible.rows.map(({ index, key, start }) => {
            const choice = found[index]
            if (!choice) return null
            return (
              <label
                key={key}
                className={`${controls.tick} ${styles.choice}`}
                style={{ transform: `translateY(${start}px)` }}
              >
                <input
                  type="checkbox"
                  checked={ticked.has(choice.id)}
                  onChange={(event) =>
                    onChange(event.target.checked ? [...selected, choice.id] : selected.filter((id) => id !== choice.id))
                  }
                />
                <span className={styles.text}>{choice.label}</span>
              </label>
            )
          })}
        </div>
      </div>
    </>
  )
}
