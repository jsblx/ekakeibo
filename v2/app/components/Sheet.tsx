import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChoiceField } from './ChoiceField.tsx'
import { leave } from './leave.ts'
import styles from './Sheet.module.css'

interface Props {
  title: string
  /** What screen readers call it, where the title alone does not say enough. */
  label?: string
  /** A line under the title. */
  about?: ReactNode
  onClose: () => void
  children: ReactNode
  /**
   * With this, the sheet is a drawer with a form: it stays at the bottom, above the keyboard of a
   * phone, while the rest scrolls.
   */
  footer?: ReactNode
  /** A tap beside it then does nothing, so that what was typed is not lost by it. */
  keepOpen?: boolean
}

/**
 * A modal window that rises from below: menus, filters and choices. The browser keeps the focus
 * inside, and gives it back to where it was once the sheet is closed.
 *
 * It is drawn at the end of the document, not where the button that opens it stands, so it never takes
 * over the colours and type of that area. React still passes its events on to the components around that
 * button: one that listens for gestures has to leave out those from a sheet, as `Hero` does.
 */
export function Sheet({ title, label, about, onClose, children, footer, keepOpen = false }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pressedOutside = useRef(false)
  // Whether a finger has come down on it. Not so for the one that held a row and is still down.
  const pressed = useRef(false)
  const titleId = useId()
  const aboutId = useId()
  const isDrawer = footer !== undefined

  // A layout effect, so that it is closed while still in the document: only then the focus goes back.
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => {
      element?.close()
      // It slides down again: see `leave`.
      if (element) leave(element, styles.leaving)
    }
  }, [])

  // The keyboard of a phone lies over the bottom of the page without moving it, so a drawer has to
  // move up by as much itself.
  useLayoutEffect(() => {
    const element = dialog.current
    const seen = window.visualViewport
    if (!isDrawer || !element || !seen) return
    const fit = () => {
      // Not while somebody has zoomed in: that also makes less of the page seen.
      const covered = seen.scale > 1.01 ? 0 : Math.max(0, window.innerHeight - seen.height - seen.offsetTop)
      const up = Math.round(covered)
      element.style.marginBottom = up ? `${up}px` : ''
      element.style.maxHeight = up ? `calc(100% - ${up}px - var(--space-2))` : ''
      if (up && element.contains(document.activeElement)) document.activeElement?.scrollIntoView({ block: 'nearest' })
    }
    fit()
    seen.addEventListener('resize', fit)
    seen.addEventListener('scroll', fit)
    return () => {
      seen.removeEventListener('resize', fit)
      seen.removeEventListener('scroll', fit)
    }
  }, [isDrawer])

  // Only after a tap or a key, so never while the page is made without a document.
  return createPortal(
    <dialog
      ref={dialog}
      className={isDrawer ? `${styles.sheet} ${styles.drawer}` : styles.sheet}
      aria-labelledby={label ? undefined : titleId}
      aria-label={label}
      aria-describedby={about ? aboutId : undefined}
      // Escape.
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      // A tap beside it closes it. Not one that began inside, or a finger still down from holding a row.
      onPointerDown={(event) => (pressedOutside.current = event.target === dialog.current)}
      onPointerDownCapture={() => (pressed.current = true)}
      // The finger that held a row leaves over the sheet, which has risen under it: that is no tap on
      // the entry that happens to be there. A keyboard and a screen reader click without a pointer.
      onClickCapture={(event) => {
        if (event.detail && !pressed.current) event.stopPropagation()
      }}
      onClick={(event) => {
        if (!keepOpen && pressedOutside.current && event.target === dialog.current) onClose()
      }}
      // A long press that opened this must not also open the menu of the browser. In a field, that menu
      // is how to paste.
      onContextMenu={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
      }}
    >
      <div className={styles.content}>
        <div className={styles.head}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          {about && (
            <p id={aboutId} className={styles.about}>
              {about}
            </p>
          )}
        </div>
        {children}
      </div>
      {isDrawer && <div className={styles.footer}>{footer}</div>}
    </dialog>,
    document.body,
  )
}

/** One entry of a menu in a sheet. */
export function SheetButton({
  children,
  pressed,
  danger,
  disabled,
  onClick,
}: {
  children: ReactNode
  /** For a choice among several: whether it is the chosen one. */
  pressed?: boolean
  danger?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className={`${styles.entry} ${danger ? styles.danger : ''}`}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export interface Option {
  id: string
  label: string
  /** A few words under the label. */
  about?: string
  /** Stands at the right end, such as a balance. */
  detail?: ReactNode
}

/** One of several, such as an account or a month. */
export function ChoiceList({
  options,
  selected,
  onChoose,
}: {
  options: Option[]
  selected: string
  onChoose: (id: string) => void
}) {
  return (
    <>
      {options.map(({ id, label, about, detail }) => (
        <SheetButton key={id} pressed={id === selected} onClick={() => onChoose(id)}>
          {detail === undefined ? (
            label
          ) : (
            <>
              <span>
                {label}
                {about && <small className={styles.words}> {about}</small>}
              </span>{' '}
              <span className={styles.detail}>{detail}</span>
            </>
          )}
        </SheetButton>
      ))}
    </>
  )
}

/** More chips than this would be a long list, which has to be virtualized. */
const MOST_CHIPS = 40

/**
 * A filter with any number of choices, each a chip that is on or off. With very many of them, it
 * opens the virtualized list of choices instead.
 */
export function Chips({
  label,
  allLabel,
  options,
  selected,
  onChange,
}: {
  label: string
  /** For that list: what nothing ticked means, like "All categories". */
  allLabel: string
  options: Option[]
  selected: string[]
  onChange: (ids: string[]) => void
}) {
  if (options.length > MOST_CHIPS) {
    return (
      <div className={styles.long}>
        <ChoiceField label={label} allLabel={allLabel} choices={options} selected={selected} onChange={onChange} />
      </div>
    )
  }
  return (
    <fieldset className={styles.chips}>
      <legend>{label}</legend>
      {options.map((option) => {
        const on = selected.includes(option.id)
        return (
          <button
            key={option.id}
            type="button"
            className={styles.chip}
            aria-pressed={on}
            onClick={() => onChange(on ? selected.filter((id) => id !== option.id) : [...selected, option.id])}
          >
            {option.label}
          </button>
        )
      })}
    </fieldset>
  )
}
