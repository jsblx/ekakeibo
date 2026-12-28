import { useState } from 'react'
import { formatShortMonth, monthsFrom } from '../data/dates.ts'
import type { Currency } from '../data/money.ts'
import { useCashFlowMonths } from '../data/queries.ts'
import { Icon } from './Icon.tsx'
import { Money } from './Money.tsx'
import styles from './MonthChoice.module.css'

interface Props {
  /** The month that is shown. */
  month: string
  firstMonth: string
  thisMonth: string
  currency: Currency | undefined
  categoryIds: string[]
  onChoose: (month: string) => void
}

/** The months to choose from, one year at a time, each with what was kept in it. */
export function MonthChoice({ month, firstMonth, thisMonth, currency, categoryIds, onChoose }: Props) {
  const [year, setYear] = useState(Number(month.slice(0, 4)))
  const [first, last] = [Number(firstMonth.slice(0, 4)), Number(thisMonth.slice(0, 4))]
  const { data, isPlaceholderData } = useCashFlowMonths({ from: `${year}-01`, until: `${year}-12`, categoryIds })
  const months = monthsFrom(`${year}-01`, 12).filter((one) => one >= firstMonth && one <= thisMonth)
  const arrow = (by: -1 | 1) => (
    <button
      type="button"
      aria-label={by < 0 ? 'Previous year' : 'Next year'}
      disabled={by < 0 ? year <= first : year >= last}
      onClick={() => setYear(year + by)}
    >
      <Icon name={by < 0 ? 'previous' : 'next'} />
    </button>
  )

  return (
    <>
      <div className={styles.year}>
        {first < last && arrow(-1)}
        <h3 aria-live="polite">{year}</h3>
        {first < last && arrow(1)}
      </div>
      {currency && <p className={styles.about}>What was kept, in {currency}</p>}
      <div className={styles.months}>
        {months.map((one) => (
          <button key={one} type="button" aria-pressed={one === month} onClick={() => onChoose(one)}>
            {formatShortMonth(one)}{' '}
            {currency && data && !isPlaceholderData && (
              <small>
                <Money
                  once
                  signed
                  money={{
                    amount: data.find((sum) => sum.month === one && sum.currency === currency)?.net ?? '0.00',
                    currency,
                  }}
                />
              </small>
            )}
          </button>
        ))}
      </div>
    </>
  )
}
