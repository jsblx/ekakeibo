import { useEffect, useRef } from 'react'
import controls from './Controls.module.css'
import styles from './PaymentDrawer.module.css'

/**
 * That a change was refused because the payment is not as it was opened any more, and the way on. It
 * takes the focus, which the button that was tapped has lost by being switched off.
 */
export function ChangedElsewhere({ message, onNewest }: { message: string; onNewest: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => button.current?.focus(), [])
  return (
    <div className={styles.elsewhere}>
      <p role="alert">{message}</p>
      <button ref={button} type="button" className={controls.button} onClick={onNewest}>
        Open newest version
      </button>
    </div>
  )
}
