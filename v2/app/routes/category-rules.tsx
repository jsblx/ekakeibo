import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { EditIcon } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column } from '../components/DataList.tsx'
import { CategoryField, RecordDialog, TextField } from '../components/Fields.tsx'
import { SuggestedRules } from '../components/SuggestedRules.tsx'
import styles from '../components/ImportReview.module.css'
import { LoadState, PageHeader } from '../components/Page.tsx'
import list from '../components/PagedList.module.css'
import type { CategoryRule } from '../data/import-types.ts'
import { useCategoryRules } from '../data/imports.ts'

export default function CategoryRules() {
  const { data, isError, refetch } = useCategoryRules()
  const [open, setOpen] = useState<'new' | CategoryRule | null>(null)
  const entries = useMemo(() => toEntries(data ?? []), [data])
  const columns = useMemo(
    (): Column<CategoryRule>[] => [
      { header: 'Contains these words', width: 'minmax(0, 1fr)', phone: 'title', cell: (rule) => rule.words },
      { header: 'Category', width: '320px', phone: 'detail', cell: (rule) => `${rule.category}: ${rule.item}` },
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
            onClick={() => setOpen(rule)}
          >
            <EditIcon />
          </button>
        ),
      },
    ],
    [],
  )

  return (
    <>
      <Link className={list.open} to="/import">
        Import
      </Link>
      <PageHeader title="Category rules">
        <button type="button" className={controls.button} onClick={() => setOpen('new')}>
          Add rule
        </button>
      </PageHeader>
      <p className={styles.text}>
        When you import a bank file, a row whose description has all the words of a rule gets its category. Only whole
        words count, in any order. If several rules fit, the one with the most words is used. A row without a rule gets
        the category that the same merchant had last time. When you have given two transactions of one merchant the same
        category by hand, a rule is suggested here.
      </p>
      <SuggestedRules />
      {data ? (
        <DataList label="Category rules" columns={columns} entries={entries} emptyText="No rules yet." />
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
      {open && <RuleDialog rule={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  )
}

function RuleDialog({ rule, onClose }: { rule?: CategoryRule; onClose: () => void }) {
  const [words, setWords] = useState(rule?.words ?? '')
  const [categoryId, setCategoryId] = useState(rule?.categoryId ?? '')
  return (
    <RecordDialog
      title={rule ? 'Edit rule' : 'Add rule'}
      action="Save"
      read={() => ({
        method: rule ? 'PATCH' : 'POST',
        path: rule ? `category-rules/${rule.id}` : 'category-rules',
        body: { words, categoryId },
      })}
      remove={
        rule && {
          title: 'Delete rule?',
          text: `The rule for “${rule.words}” is deleted. Transactions that are saved already keep their category.`,
          change: { method: 'DELETE', path: `category-rules/${rule.id}` },
        }
      }
      onClose={onClose}
    >
      <TextField label="Contains these words, like corner grocery" maxLength={80} value={words} onChange={setWords} />
      <CategoryField required value={categoryId} onChange={setCategoryId} />
    </RecordDialog>
  )
}
