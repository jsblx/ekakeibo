import { useCallback, useMemo, useState, type FormEvent } from 'react'
import { formatDay, formatMonth } from '../data/dates.ts'
import type { BankRow, ReviewedRow } from '../data/import-types.ts'
import { useImportReview } from '../data/imports.ts'
import { addAmounts, formatMoney, signOf } from '../data/money.ts'
import { useCategories } from '../data/queries.ts'
import type { AccountDetails } from '../data/sharing-types.ts'
import { useChange } from '../data/sharing.ts'
import type { Category } from '../data/types.ts'
import { SelectField, TickField, Toolbar } from './Controls.tsx'
import controls from './Controls.module.css'
import { DataList, toEntries, type Column } from './DataList.tsx'
import { Dialog } from './Dialog.tsx'
import { CategoryField } from './Fields.tsx'
import styles from './ImportReview.module.css'
import form from './NoteDialogs.module.css'
import { Figure, Hero, Problem } from './Page.tsx'
import list from './PagedList.module.css'

/** A row of the file with what the server knows about it and what the person chose. */
export interface ReviewItem extends BankRow, ReviewedRow {
  id: string
  index: number
  included: boolean
  /** The person chose another category than the one offered. */
  corrected: boolean
}

interface Choice {
  included?: boolean
  categoryId?: string | null
}

const SHOWN = {
  all: { label: 'All rows', fits: () => true },
  duplicates: { label: 'Possible duplicates', fits: (item: ReviewItem) => item.duplicate !== null },
  uncategorized: { label: 'Without a category', fits: (item: ReviewItem) => item.categoryId === null },
} as const
type Shown = keyof typeof SHOWN

const rowsText = (count: number) => `${count.toLocaleString('en-CA')} ${count === 1 ? 'transaction' : 'transactions'}`

interface Props {
  account: AccountDetails
  fileName: string
  /** Another one whenever the file is read in another way. */
  fileKey: string
  rows: BankRow[]
  onSaved: (message: string) => void
  onClose: () => void
}

/** Asks the server about the rows of a file, and then shows them. */
export function ImportReview(props: Props) {
  const { data, error, refetch } = useImportReview(props.account.id, props.fileKey, props.rows)
  if (data) return <ReviewList {...props} reviewed={data} />
  if (!error) return <p role="status">Looking for duplicates and categories…</p>
  return (
    <>
      <Problem error={error} />
      <button type="button" className={controls.button} onClick={() => void refetch()}>
        Try again
      </button>
    </>
  )
}

/** Every row can be left out or get another category. Nothing is saved before the button is used. */
function ReviewList({ account, fileName, rows, reviewed, onSaved, onClose }: Props & { reviewed: ReviewedRow[] }) {
  // One for this review: if an answer gets lost, trying again cannot save it twice.
  const [importId] = useState(() => crypto.randomUUID())
  const [choices, setChoices] = useState<ReadonlyMap<number, Choice>>(new Map())
  const [shown, setShown] = useState<Shown>('all')
  const [open, setOpen] = useState<ReviewItem | null>(null)
  const categories = useCategories()
  const save = useChange()
  const { currency } = account

  const mine = useMemo(
    () => new Map(categories.data?.filter(({ isMine }) => isMine).map((category) => [category.id, category])),
    [categories.data],
  )
  const items = useMemo(
    () =>
      rows
        .map((row, index): ReviewItem => {
          const known = reviewed[index]!
          const choice = choices.get(index)
          const categoryId = choice?.categoryId === undefined ? known.categoryId : choice.categoryId
          return {
            ...row,
            ...known,
            id: String(index),
            index,
            included: choice?.included ?? known.duplicate?.recommendation !== 'skip',
            // One that was deleted meanwhile could not be saved.
            categoryId: categoryId && categories.data && !mine.has(categoryId) ? null : categoryId,
            because: choice?.categoryId === undefined ? known.because : null,
            corrected: choice?.categoryId !== undefined && choice.categoryId !== known.categoryId,
          }
        })
        // The newest first, as among the transactions.
        .reverse(),
    [rows, reviewed, choices, categories.data, mine],
  )
  const included = useMemo(() => items.filter((item) => item.included), [items])
  const visible = useMemo(() => items.filter(SHOWN[shown].fits), [items, shown])
  const entries = useMemo(() => toEntries(visible, { labelOf: (item) => formatMonth(item.date.slice(0, 7)) }), [visible])
  const [moneyIn, moneyOut] = useMemo(() => {
    const amounts = included.map((item) => item.amount)
    return [1, -1].map((sign) => addAmounts('0', ...amounts.filter((amount) => signOf(amount) === sign))) as [string, string]
  }, [included])

  const choose = useCallback((indexes: number[], choice: Choice) => {
    setChoices((before) => {
      const after = new Map(before)
      for (const index of indexes) after.set(index, { ...after.get(index), ...choice })
      return after
    })
  }, [])
  const columns = useMemo(
    () => reviewColumns(currency, mine, (item, included) => choose([item.index], { included }), setOpen),
    [currency, mine, choose],
  )

  const duplicates = items.filter((item) => item.duplicate).length
  const money = (amount: string) => formatMoney({ amount, currency }, { signed: true })

  function submit() {
    save.mutate(
      {
        method: 'POST',
        path: 'imports',
        body: {
          id: importId,
          accountId: account.id,
          fileName,
          // The oldest first again.
          rows: included
            .toReversed()
            .map(({ date, description, amount, categoryId, corrected }) => ({
              date,
              description,
              amount,
              categoryId,
              corrected,
            })),
        },
      },
      { onSuccess: () => onSaved(`${rowsText(included.length)} saved to ${account.name}.`) },
    )
  }

  return (
    <>
      <Hero>
        <Figure
          figures={[
            {
              money: { amount: addAmounts(moneyIn, moneyOut), currency },
              signed: true,
              words: 'net',
              lines: [
                ['In', money(moneyIn)],
                ['Out', money(moneyOut)],
                ['Rows in the file', items.length.toLocaleString('en-CA')],
                ['Possible duplicates', duplicates.toLocaleString('en-CA')],
                ['To save', included.length.toLocaleString('en-CA')],
              ],
            },
          ]}
        />
      </Hero>
      {duplicates > 0 && (
        <p className={styles.text}>
          Possible duplicates resemble something that is on the account already, or an earlier row of the file. Those
          with the same day and amount are not ticked. Tick one to save it anyway.
        </p>
      )}
      <Problem error={save.error} />
      <Toolbar>
        <SelectField label="Show" value={shown} onChange={(value) => setShown(value as Shown)}>
          {Object.entries(SHOWN).map(([value, { label }]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
      </Toolbar>
      <div className={`${form.actions} ${styles.text}`}>
        <button type="button" className={controls.quietButton} disabled={save.isPending} onClick={onClose}>
          Close without saving
        </button>
        <button
          type="button"
          className={controls.button}
          // Without the categories, one that is gone could not be told.
          disabled={save.isPending || included.length === 0 || !categories.data}
          onClick={submit}
        >
          Save {rowsText(included.length)}
        </button>
      </div>
      <DataList label="Rows of the file" columns={columns} entries={entries} emptyText="No rows like that." />
      {open && (
        <ReviewCategoryDialog
          item={open}
          others={items.filter((item) => item.merchant && item.merchant === open.merchant && item.index !== open.index)}
          onChoose={(indexes, categoryId) => choose(indexes, { categoryId })}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}

const REASONS = { rule: 'From a rule', merchant: 'As last time' }

function reviewColumns(
  currency: string,
  categories: Map<string, Category>,
  onInclude: (item: ReviewItem, included: boolean) => void,
  onCategory: (item: ReviewItem) => void,
): Column<ReviewItem>[] {
  return [
    {
      header: 'Save',
      width: '44px',
      phone: 'action',
      cell: (item) => (
        <label className={styles.tick}>
          <input
            type="checkbox"
            aria-label={`Save ${item.description}, ${formatDay(item.date)}`}
            checked={item.included}
            onChange={(event) => onInclude(item, event.target.checked)}
          />
        </label>
      ),
    },
    { header: 'Date', width: '100px', phone: 'detail', cell: (item) => formatDay(item.date) },
    {
      header: 'Description',
      width: 'minmax(0, 1fr)',
      phone: 'title',
      cell: (item) => (
        <>
          {item.description}
          {item.duplicate && (
            <span className={list.small}>
              {`${item.duplicate.kind === 'duplicate' ? 'Duplicate of' : 'Possible duplicate of'} “${item.duplicate.match.description}”, ${formatDay(item.duplicate.match.date)}, ${formatMoney({ amount: item.duplicate.match.amount, currency }, { signed: true })}${
                item.duplicate.match.where === 'file' ? `, row ${item.duplicate.match.index + 1} of this file` : ', on this account'
              }`}
            </span>
          )}
        </>
      ),
    },
    {
      header: 'Category',
      width: '180px',
      phone: 'detail',
      cell: (item) => {
        const name = categories.get(item.categoryId ?? '')?.item
        return (
          <button
            type="button"
            className={styles.category}
            aria-label={`Category of ${item.description}, ${formatDay(item.date)}: ${name ?? 'none'}`}
            onClick={() => onCategory(item)}
          >
            <span className={styles.name}>{name ?? 'Choose category'}</span>
            {name && item.because && <span className={list.small}>{REASONS[item.because]}</span>}
          </button>
        )
      },
    },
    {
      header: 'Amount',
      width: '140px',
      phone: 'value',
      end: true,
      cell: (item) => (
        <span className={list.amount}>{formatMoney({ amount: item.amount, currency }, { signed: true })}</span>
      ),
    },
  ]
}

function ReviewCategoryDialog({
  item,
  others,
  onChoose,
  onClose,
}: {
  item: ReviewItem
  /** The other rows of the same merchant. */
  others: ReviewItem[]
  onChoose: (indexes: number[], categoryId: string | null) => void
  onClose: () => void
}) {
  const [categoryId, setCategoryId] = useState(item.categoryId ?? '')
  const [forAll, setForAll] = useState(true)

  function submit(event: FormEvent) {
    event.preventDefault()
    onChoose([item, ...(forAll ? others : [])].map(({ index }) => index), categoryId || null)
    onClose()
  }

  return (
    <Dialog title="Set category" onClose={onClose}>
      <form className={form.form} onSubmit={submit}>
        <p>
          <strong>{item.description}</strong>
          <br />
          {formatDay(item.date)}
        </p>
        <CategoryField value={categoryId} onChange={setCategoryId} />
        {others.length > 0 && (
          <div>
            <TickField
              label={`Also for ${others.length === 1 ? 'the other row' : `the ${others.length.toLocaleString('en-CA')} other rows`} of this merchant`}
              value={forAll}
              onChange={setForAll}
            />
          </div>
        )}
        <div className={form.actions}>
          <button type="button" className={controls.quietButton} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={controls.button}>
            Set category
          </button>
        </div>
      </form>
    </Dialog>
  )
}
