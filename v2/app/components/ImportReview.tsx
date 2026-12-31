import { useCallback, useMemo, useState, type FormEvent } from 'react'
import { formatDay, formatMonth } from '../data/dates.ts'
import type { BankRow, DuplicateFlag, ReviewedRow } from '../data/import-types.ts'
import { useImportReview } from '../data/imports.ts'
import { addAmounts, formatMoney, signOf } from '../data/money.ts'
import { Amount } from './Money.tsx'
import { useCategories } from '../data/queries.ts'
import type { AccountDetails } from '../data/sharing-types.ts'
import { useChange } from '../data/sharing.ts'
import type { Category } from '../data/types.ts'
import { SelectField, TickField } from './Controls.tsx'
import controls from './Controls.module.css'
import { DataList, toEntries, type Column } from './DataList.tsx'
import { Dialog } from './Dialog.tsx'
import { CategoryField } from './Fields.tsx'
import styles from './ImportReview.module.css'
import form from './NoteDialogs.module.css'
import { Figure, Hero } from './Page.tsx'
import { ProblemPopup } from './ProblemPopup.tsx'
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
  uncategorized: { label: 'Without a category', fits: (item: ReviewItem) => item.categoryId === null },
} as const
type Shown = keyof typeof SHOWN

const rowsText = (count: number) => `${count.toLocaleString('en-CA')} ${count === 1 ? 'transaction' : 'transactions'}`
const number = (count: number) => count.toLocaleString('en-CA')

/** A flagged row that the person decided about otherwise than recommended. */
const isOverridden = (item: ReviewItem) =>
  item.duplicate !== null && item.included !== (item.duplicate.recommendation === 'import')

interface Props {
  account: AccountDetails
  fileName: string
  /** Another one whenever the file is read in another way. */
  fileKey: string
  rows: BankRow[]
  /** 1 shows nothing of it, 2 is detect and flag, 3 is confirm. What was chosen in one stays in the others. */
  step: 1 | 2 | 3
  onStep: (step: 2 | 3) => void
  onSaved: (message: string) => void
  onClose: () => void
}

/** Sends the staged rows to the detection, and then shows what it flagged. */
export function ImportReview(props: Props) {
  const { data, error, refetch } = useImportReview(props.account.id, props.fileKey, props.rows)
  if (data) return <ReviewList {...props} reviewed={data} />
  if (props.step === 1) return null
  const close = (
    <button type="button" className={controls.quietButton} onClick={props.onClose}>
      Close without saving
    </button>
  )
  if (!error) {
    return (
      <>
        <p className={styles.state} role="status">
          Looking for duplicates and categories…
        </p>
        <div className={styles.bar}>{close}</div>
      </>
    )
  }
  return (
    <>
      <div className={styles.state} role="alert">
        <p className={controls.error}>{error.message}</p>
        <p>The rows could not be compared with the account. Nothing was saved.</p>
      </div>
      <div className={styles.bar}>
        {close}
        <button type="button" className={controls.button} onClick={() => void refetch()}>
          Try again
        </button>
      </div>
    </>
  )
}

/**
 * Step 2: the flagged rows with their recommendation, each of which can be decided otherwise, and the
 * other rows, which can be left out or get another category. Step 3: what will be saved, and the
 * button that saves it. Nothing is saved before that.
 */
function ReviewList({
  account,
  fileName,
  rows,
  reviewed,
  step,
  onStep,
  onSaved,
  onClose,
}: Props & { reviewed: ReviewedRow[] }) {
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
  const flagged = useMemo(() => items.filter((item) => item.duplicate), [items])
  const flaggedEntries = useMemo(() => toEntries(flagged), [flagged])
  const entries = useMemo(
    () =>
      toEntries(
        items.filter((item) => !item.duplicate && SHOWN[shown].fits(item)),
        { labelOf: (item) => formatMonth(item.date.slice(0, 7)) },
      ),
    [items, shown],
  )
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
  const [columns, flaggedColumns] = useMemo(() => {
    const include = (item: ReviewItem, included: boolean) => choose([item.index], { included })
    return [reviewColumns(currency, mine, include, setOpen), flaggedRowColumns(currency, mine, include, setOpen)]
  }, [currency, mine, choose])

  const skipped = flagged.filter((item) => !item.included).length
  const overridden = flagged.filter(isOverridden).length
  const leftOut = items.length - flagged.length - (included.length - (flagged.length - skipped))
  const money = (amount: string) => formatMoney({ amount, currency }, { signed: true })
  if (step === 1) return null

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

  if (step === 3) {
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
                  ['Rows staged', number(items.length)],
                  ['To add', number(included.length)],
                  ['Skipped as duplicates', number(skipped)],
                  ['Recommendations overridden', number(overridden)],
                  ...(leftOut > 0 ? [['Left out by you', number(leftOut)] as [string, string]] : []),
                ],
              },
            ]}
          />
        </Hero>
        <p className={styles.text}>
          {included.length === 0
            ? 'No row is chosen, so there is nothing to save.'
            : `${rowsText(included.length)} will be added to ${account.name}. Nothing is saved until you use the button.`}
        </p>
        {/* Over the top of the page: the button that is tried again stays where it is. */}
        <ProblemPopup error={save.error} />
        <div className={styles.bar}>
          <button type="button" className={controls.quietButton} disabled={save.isPending} onClick={() => onStep(2)}>
            Back
          </button>
          <button
            type="button"
            className={controls.button}
            // Without the categories, one that is gone could not be told.
            disabled={save.isPending || included.length === 0 || !categories.data}
            onClick={submit}
          >
            {save.isPending ? 'Saving…' : `Save ${rowsText(included.length)}`}
          </button>
        </div>
      </>
    )
  }

  return (
    <>
      <p className={styles.text}>
        {flagged.length === 0
          ? `No rows are flagged: none of the ${number(items.length)} staged ${items.length === 1 ? 'row resembles' : 'rows resemble'} a transaction on this account or another row of the file.`
          : `${number(flagged.length)} of ${number(items.length)} staged ${items.length === 1 ? 'row is' : 'rows are'} flagged: ${flagged.length === 1 ? 'it resembles' : 'they resemble'} a transaction on this account or another row of the file. Each has a recommendation, which you can change.`}
      </p>
      {flagged.length > 0 && (
        <>
          <h2 className={styles.heading}>Flagged rows</h2>
          <DataList
            label="Flagged rows"
            columns={flaggedColumns}
            entries={flaggedEntries}
            emptyText="No rows are flagged."
            classOf={(item) => `${styles.flagged} ${isOverridden(item) ? styles.overridden : ''}`}
          />
        </>
      )}
      <h2 className={styles.heading}>{flagged.length > 0 ? 'Other rows' : 'Rows of the file'}</h2>
      <div className={styles.fields}>
        <SelectField label="Show" value={shown} onChange={(value) => setShown(value as Shown)}>
          {Object.entries(SHOWN).map(([value, { label }]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
      </div>
      <DataList
        label="Rows of the file"
        columns={columns}
        entries={entries}
        emptyText={flagged.length === items.length ? 'Every row of the file is flagged.' : 'No rows like that.'}
      />
      {/* Stays at the lower edge, over the rows, so that the way on needs no scrolling back. */}
      <div className={styles.bar}>
        <button type="button" className={controls.quietButton} onClick={onClose}>
          Close without saving
        </button>
        <button type="button" className={controls.button} onClick={() => onStep(3)}>
          Go on to confirm
        </button>
      </div>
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
const DECISIONS = { skip: 'Skip', import: 'Import', merge: 'Merge' }

function categoryColumn(categories: Map<string, Category>, onCategory: (item: ReviewItem) => void): Column<ReviewItem> {
  return {
    header: 'Category',
    width: '160px',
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
          {name && item.because && <span className={`${list.small} ${styles.because}`}>{REASONS[item.because]}</span>}
        </button>
      )
    },
  }
}

function amountColumn(currency: string): Column<ReviewItem> {
  return {
    header: 'Amount',
    width: '120px',
    phone: 'value',
    end: true,
    // As among the transactions: a plus and the accent for money coming in, a minus for money going out.
    cell: (item) => (
      <span className={styles.amount}>
        <Amount money={{ amount: item.amount, currency }} signed tone={signOf(item.amount) > 0 ? 'in' : undefined} />
      </span>
    ),
  }
}

/** The signals that matched, as words: "date, amount, description (closely)". */
function signalsText({ signals }: DuplicateFlag) {
  return (['date', 'amount', 'description'] as const)
    .filter((signal) => signals[signal])
    .map((signal) => (signals[signal] === 'close' ? `${signal} (closely)` : signal))
    .join(', ')
}

/** The rows that the detection flagged: what each resembles, what is recommended, and the decision. */
function flaggedRowColumns(
  currency: string,
  categories: Map<string, Category>,
  onInclude: (item: ReviewItem, included: boolean) => void,
  onCategory: (item: ReviewItem) => void,
): Column<ReviewItem>[] {
  // Only flagged rows are in this list.
  const flag = (item: ReviewItem) => item.duplicate!
  return [
    // Stacked, the day stands under the description, in the same cell.
    { header: 'Date', width: '96px', phone: 'hidden', cell: (item) => formatDay(item.date) },
    {
      header: 'Staged row',
      width: 'minmax(0, 1fr)',
      phone: 'title',
      cell: (item) => (
        <>
          <span className={styles.description}>{item.description}</span>
          <span className={`${list.small} ${styles.stackedOnly}`}>{formatDay(item.date)}</span>
          <span className={list.small}>
            <strong className={styles.kind}>{flag(item).kind === 'duplicate' ? 'Duplicate' : 'Possible duplicate'}</strong>
            {`. Matched: ${signalsText(flag(item))}`}
          </span>
        </>
      ),
    },
    amountColumn(currency),
    {
      header: 'Resembles',
      width: 'minmax(0, 1fr)',
      phone: 'wide',
      cell: (item) => {
        const { match } = flag(item)
        return (
          <span className={styles.match}>
            <span className={`${list.small} ${styles.stackedOnly}`}>Resembles </span>
            <span className={styles.description}>“{match.description}”</span>
            <span className={list.small}>
              {`${formatDay(match.date)}, ${formatMoney({ amount: match.amount, currency }, { signed: true })}, ${
                match.where === 'file' ? 'another row of this file' : 'on this account'
              }`}
            </span>
          </span>
        )
      },
    },
    {
      header: 'Decision',
      width: '176px',
      phone: 'wide',
      cell: (item) => {
        const { recommendation } = flag(item)
        return (
          <span className={styles.decision}>
            {/* Two buttons side by side: one tap decides, and both choices are seen at once. */}
            <span
              className={styles.segments}
              role="radiogroup"
              aria-label={`Decision for ${item.description}, ${formatDay(item.date)}`}
            >
              {(['skip', 'import'] as const).map((value) => (
                <label key={value} className={styles.segment}>
                  <input
                    type="radio"
                    name={`decision ${item.id}`}
                    value={value}
                    checked={item.included === (value === 'import')}
                    onChange={() => onInclude(item, value === 'import')}
                  />
                  <span>{DECISIONS[value]}</span>
                </label>
              ))}
            </span>
            <span className={list.small}>
              Recommended: {DECISIONS[recommendation]}
              {isOverridden(item) && <strong className={styles.changed}> Overridden</strong>}
            </span>
          </span>
        )
      },
    },
    categoryColumn(categories, onCategory),
  ]
}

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
      cell: (item) => <span className={styles.description}>{item.description}</span>,
    },
    { ...categoryColumn(categories, onCategory), width: '180px' },
    { ...amountColumn(currency), width: '140px' },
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
