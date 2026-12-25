import { useMemo } from 'react'
import type { RuleSuggestion } from '../data/import-types.ts'
import { useRuleSuggestions } from '../data/imports.ts'
import { useChange } from '../data/sharing.ts'
import controls from './Controls.module.css'
import { DataList, toEntries, type Column } from './DataList.tsx'
import styles from './ImportReview.module.css'
import { Problem } from './Page.tsx'
import buttons from './TransferDialogs.module.css'

type Item = RuleSuggestion & { id: string }

/** Rules made from what was corrected again and again, to add or to say no to. */
export function SuggestedRules() {
  const { data } = useRuleSuggestions()
  const save = useChange()
  const { mutate, isPending } = save
  const entries = useMemo(() => toEntries((data ?? []).map((one): Item => ({ ...one, id: one.words }))), [data])
  const columns = useMemo(
    (): Column<Item>[] => [
      { header: 'Contains these words', width: 'minmax(0, 1fr)', phone: 'title', cell: (rule) => rule.words },
      { header: 'Category', width: '180px', phone: 'detail', cell: (rule) => `${rule.category}: ${rule.item}` },
      {
        header: 'Because of',
        width: '140px',
        phone: 'detail',
        cell: (rule) => `${rule.count} corrections${rule.ruleId ? ', changes your rule' : ''}`,
      },
      {
        header: 'Actions',
        hideHeader: true,
        width: '230px',
        phone: 'wide',
        end: true,
        cell: ({ words, categoryId, ruleId }) => (
          <div className={buttons.row}>
            <button
              type="button"
              className={controls.quietButton}
              aria-label={`Dismiss the suggested rule: ${words}`}
              disabled={isPending}
              onClick={() =>
                mutate({ method: 'POST', path: 'rule-suggestions/dismiss', body: { words, categoryId } })
              }
            >
              Dismiss
            </button>
            <button
              type="button"
              className={controls.button}
              aria-label={`${ruleId ? 'Change' : 'Add'} the suggested rule: ${words}`}
              disabled={isPending}
              onClick={() =>
                mutate({
                  method: ruleId ? 'PATCH' : 'POST',
                  path: ruleId ? `category-rules/${ruleId}` : 'category-rules',
                  body: { words, categoryId },
                })
              }
            >
              {ruleId ? 'Change rule' : 'Add rule'}
            </button>
          </div>
        ),
      },
    ],
    [mutate, isPending],
  )

  if (!data?.length) return null
  return (
    <>
      <h2 className={styles.heading}>Suggested rules</h2>
      <Problem error={save.error} />
      <DataList label="Suggested rules" columns={columns} entries={entries} emptyText="" />
      <h2 className={styles.heading}>Your rules</h2>
    </>
  )
}
