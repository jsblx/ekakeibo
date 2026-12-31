import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { leave } from './leave.ts'
import styles from './Dialog.module.css'

/** A modal window, open as long as it is rendered. The browser keeps the focus inside. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  // A layout effect, so that it is closed while still in the document: only then the focus goes back to
  // where it was, such as the row whose menu opened this.
  useLayoutEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => {
      element?.close()
      // It fades out: see `leave`.
      if (element) leave(element, styles.leaving)
    }
  }, [])

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby={titleId}
      // Escape. The owner of the dialog decides whether it closes now.
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <h2 id={titleId} className={styles.title}>
        {title}
      </h2>
      {children}
    </dialog>
  )
}
