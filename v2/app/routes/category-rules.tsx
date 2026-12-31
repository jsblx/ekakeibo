import { useMemo, useState } from 'react'
import { EditIcon } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, ON_WIDE_SCREENS, toEntries, type Column, type RowDetails } from '../components/DataList.tsx'
import { CategoryField, RecordDialog, TextField } from '../components/Fields.tsx'
import { SuggestedRules } from '../components/SuggestedRules.tsx'
import styles from '../components/ImportReview.module.css'
import { LoadState, PageHeader } from '../components/Page.tsx'
import { useIsPhone } from '../components/useIsPhone.ts'
import type { CategoryRule } from '../data/import-types.ts'
import { useCategoryRules, useRuleSuggestions } from '../data/imports.ts'

/** What a rule says, to read. */
const READING: Column<CategoryRule>[] = [
  { header: 'Contains these words', width: 'minmax(0, 1fr)', phone: 'title', cell: (rule) => rule.words },
  { header: 'Category', width: 'minmax(0, 1fr)', phone: 'hidden', cell: (rule) => `${rule.category}: ${rule.item}` },
  {
    header: 'What it does',
    width: '0',
    phone: 'detail',
    stackedOnly: true,
    cell: (rule) => `Becomes ${rule.item}`,
  },
]

export default function CategoryRules() {
  const { data, isError, refetch } = useCategoryRules()
  const [open, setOpen] = useState<{ rule?: CategoryRule; remove?: boolean } | null>(null)
  // Only the way back and the words above the lists differ on a phone: a rule is written and changed there too.
  const phone = useIsPhone()
  const suggested = useRuleSuggestions().data?.length ?? 0
  const entries = useMemo(() => toEntries(data ?? [], { labelOf: () => 'Rules' }), [data])
  const columns = useMemo(
    (): Column<CategoryRule>[] => [
      ...READING,
      {
        header: 'Actions',
        hideHeader: true,
        width: '44px',
        phone: 'action',
        cell: (rule) => (
          <button
            type="button"
            className={controls.iconButton}
            aria-label={`Edit rule: ${rule.words}`}
            onClick={() => setOpen({ rule })}
          >
            <EditIcon />
          </button>
        ),
      },
    ],
    [],
  )

  const rowOf = (rule: CategoryRule): RowDetails => ({
    name: rule.words,
    actions: [
      { label: 'Edit rule', onSelect: () => setOpen({ rule }) },
      { label: 'Delete rule…', danger: true, onSelect: () => setOpen({ rule, remove: true }) },
    ],
  })

  return (
    <>
      <PageHeader
        title="Category rules"
        back={phone ? { to: '/more', label: 'Back to More' } : { to: '/import', label: 'Back to Import' }}
        add={{ label: 'Add rule', onClick: () => setOpen({}) }}
        short={data && `${data.length.toLocaleString('en-CA')} ${data.length === 1 ? 'rule' : 'rules'}`}
      />
      {phone ? (
        <p className={`${styles.text} ${styles.after}`}>
          {suggested > 0 && <strong>Hold {suggested === 1 ? 'the' : 'a'} suggestion to add or dismiss it. </strong>}
          Rules give the rows of a bank file their category when it is imported. Hold a rule to change or delete it.
        </p>
      ) : (
        <p className={styles.text}>
          When you import a bank file, a row whose description has all the words of a rule gets its category. Only whole
          words count, in any order. If several rules fit, the one with the most words is used. A row without a rule gets
          the category that the same merchant had last time. When you have given two transactions of one merchant the
          same category by hand, a rule is suggested here.
        </p>
      )}
      <SuggestedRules phone={phone} />
      {data ? (
        <DataList
          label="Category rules"
          columns={columns}
          entries={entries}
          rowOf={rowOf}
          emptyText="No rules yet."
          tableFrom={phone ? undefined : ON_WIDE_SCREENS}
        />
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
      {open && <RuleDialog rule={open.rule} startRemoving={open.remove} onClose={() => setOpen(null)} />}
    </>
  )
}

function RuleDialog({
  rule,
  startRemoving,
  onClose,
}: {
  rule?: CategoryRule
  startRemoving?: boolean
  onClose: () => void
}) {
  const [words, setWords] = useState(rule?.words ?? '')
  const [categoryId, setCategoryId] = useState(rule?.categoryId ?? '')
  return (
    <RecordDialog
      title={rule ? 'Edit rule' : 'Add rule'}
      action="Save"
      read={() =>
        categoryId
          ? {
              method: rule ? 'PATCH' : 'POST',
              path: rule ? `category-rules/${rule.id}` : 'category-rules',
              body: { words, categoryId },
            }
          : 'Choose a category.'
      }
      remove={
        rule && {
          title: 'Delete rule?',
          text: `The rule for “${rule.words}” is deleted. Transactions that are saved already keep their category.`,
          change: { method: 'DELETE', path: `category-rules/${rule.id}` },
        }
      }
      startRemoving={startRemoving}
      onClose={onClose}
    >
      <TextField label="Contains these words, like corner grocery" maxLength={80} value={words} onChange={setWords} />
      <CategoryField required value={categoryId} onChange={setCategoryId} />
    </RecordDialog>
  )
}
