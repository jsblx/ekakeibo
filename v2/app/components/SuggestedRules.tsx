import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { RuleSuggestion } from '../data/import-types.ts'
import { useRuleSuggestions } from '../data/imports.ts'
import { useChange } from '../data/sharing.ts'
import controls from './Controls.module.css'
import { DataList, ON_WIDE_SCREENS, toEntries, type Column, type RowDetails } from './DataList.tsx'
import { Problem } from './Page.tsx'
import buttons from './TransferDialogs.module.css'

type Item = RuleSuggestion & { id: string }

/** What a suggested rule says, to read. A wide screen adds the answers to it. */
const READING: Column<Item>[] = [
  { header: 'Contains these words', width: 'minmax(0, 1fr)', phone: 'title', cell: (rule) => rule.words },
  { header: 'Category', width: 'minmax(0, 1fr)', phone: 'hidden', cell: (rule) => `${rule.category}: ${rule.item}` },
  {
    header: 'What it does',
    width: '0',
    phone: 'detail',
    stackedOnly: true,
    cell: (rule) => `Becomes ${rule.item}`,
  },
  {
    header: 'Because of',
    width: '100px',
    phone: 'hidden',
    cell: (rule) => `${rule.count} corrections${rule.ruleId ? ', changes your rule' : ''}`,
  },
]

/**
 * Up to here the list (the window less the 264px beside it) is under 600px wide: 'Because of' would
 * leave the words and the category some 55px each, so it is left out.
 */
const NARROW = '(max-width: 863px)'

function onNarrow(onChange: () => void) {
  const query = window.matchMedia?.(NARROW)
  query?.addEventListener('change', onChange)
  return () => query?.removeEventListener('change', onChange)
}

/** Rules made from what was corrected again and again, to add or to say no to. */
export function SuggestedRules({ phone }: { phone: boolean }) {
  const { data } = useRuleSuggestions()
  const save = useChange()
  const { mutate, isPending } = save
  const entries = useMemo(() => toEntries(
    (data ?? []).map((one): Item => ({ ...one, id: one.words })),
    { labelOf: () => 'Suggested from your corrections' },
  ), [data])
  const dismiss = useCallback(
    ({ words, categoryId }: Item) =>
      mutate({ method: 'POST', path: 'rule-suggestions/dismiss', body: { words, categoryId } }),
    [mutate],
  )
  const accept = useCallback(
    ({ words, categoryId, ruleId }: Item) =>
      mutate({
        method: ruleId ? 'PATCH' : 'POST',
        path: ruleId ? `category-rules/${ruleId}` : 'category-rules',
        body: { words, categoryId },
      }),
    [mutate],
  )
  const narrow = useSyncExternalStore(onNarrow, () => window.matchMedia?.(NARROW).matches ?? false, () => false)
  const columns = useMemo((): Column<Item>[] => {
    // A phone has no buttons here: they are in the menu that holding opens.
    if (phone) return READING
    const reading = narrow ? READING.filter((column) => column.header !== 'Because of') : READING
    const actions: Column<Item> = {
      header: 'Actions',
      hideHeader: true,
      width: '210px',
      phone: 'action',
      end: true,
      cell: (rule) => (
        <div className={buttons.row}>
          <button
            type="button"
            className={controls.quietButton}
            aria-label={`Dismiss the suggested rule: ${rule.words}`}
            disabled={isPending}
            onClick={() => dismiss(rule)}
          >
            Dismiss
          </button>
          <button
            type="button"
            className={controls.button}
            aria-label={`${rule.ruleId ? 'Change' : 'Add'} the suggested rule: ${rule.words}`}
            disabled={isPending}
            onClick={() => accept(rule)}
          >
            {rule.ruleId ? 'Change rule' : 'Add rule'}
          </button>
        </div>
      ),
    }
    return [...reading, actions]
  }, [phone, narrow, dismiss, accept, isPending])

  const rowOf = (rule: Item): RowDetails => ({
    name: rule.words,
    facts: [
      ['Comes from', `${rule.count} corrections`],
      ['Would act on', 'the next import'],
      ...(rule.ruleId ? [['Changes', 'your rule'] as [string, string]] : []),
    ],
    actions: [
      { label: rule.ruleId ? 'Change rule' : 'Add rule', disabled: isPending, onSelect: () => accept(rule) },
      { label: 'Dismiss', danger: true, disabled: isPending, onSelect: () => dismiss(rule) },
    ],
  })

  if (!data?.length) return null
  return (
    <>
      <Problem error={save.error} />
      {/* One list at every width, so that an answer that is being saved keeps it locked. */}
      <DataList
        label="Suggested rules"
        columns={columns}
        entries={entries}
        rowOf={rowOf}
        // As the design shows it on a phone: what the first one comes from is there without a tap.
        openFirst={phone}
        tableFrom={phone ? undefined : ON_WIDE_SCREENS}
        emptyText=""
      />
    </>
  )
}
