// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DataList, ON_WIDE_SCREENS, toEntries, type Column } from '../../app/components/DataList.tsx'

interface Line {
  id: string
  group: string
}

const columns: Column<Line>[] = [{ header: 'Name', width: '1fr', phone: 'title', cell: (line) => line.id }]
const lines = Array.from({ length: 1000 }, (_, i) => ({ id: `line ${i}`, group: i < 500 ? 'First' : 'Second' }))
const entries = toEntries(lines, { labelOf: (line) => line.group })

// jsdom has no layout, so every row is given a height, and it cannot scroll.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test('puts one heading before each group', () => {
  expect(entries).toHaveLength(1002)
  expect(entries.filter((entry) => entry.type === 'group').map((entry) => entry.key)).toEqual([
    'group:First',
    'group:Second',
  ])
})

test('has only the rows near the screen in the document, and says how many there are', () => {
  render(<DataList label="Lines" columns={columns} entries={entries} emptyText="Nothing" />)
  expect(screen.getByRole('table', { name: 'Lines' }).getAttribute('aria-rowcount')).toBe('1003')
  const rows = screen.getAllByRole('row').length
  expect(rows).toBeGreaterThan(5)
  expect(rows).toBeLessThan(50)
  expect(screen.getByText('line 0')).toBeTruthy()
  expect(screen.queryByText('line 900')).toBeNull()
})

test('asks for the next page only near the end', () => {
  const onEndReached = vi.fn()
  const { rerender } = render(
    <DataList label="Lines" columns={columns} entries={entries} emptyText="Nothing" onEndReached={onEndReached} />,
  )
  expect(onEndReached).not.toHaveBeenCalled()
  rerender(
    <DataList
      label="Lines"
      columns={columns}
      entries={entries.slice(0, 10)}
      emptyText="Nothing"
      onEndReached={onEndReached}
    />,
  )
  expect(onEndReached).toHaveBeenCalled()
})

test('says when there is nothing', () => {
  render(<DataList label="Lines" columns={columns} entries={[]} emptyText="Nothing here." />)
  expect(screen.getByText('Nothing here.')).toBeTruthy()
  expect(screen.queryByRole('table')).toBeNull()
})

test('is a table from 830px, or from the width that the list names', () => {
  const stackedRows = () => document.querySelectorAll('[data-row-button]').length
  const few = entries.slice(0, 5)
  const rowOf = (line: Line) => ({ name: line.id, actions: [{ label: 'Edit', onSelect: () => undefined }] })
  const shared = { label: 'Lines', columns, entries: few, emptyText: 'Nothing', rowOf }
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 505, top: 0 } as DOMRect)

  const { rerender } = render(<DataList {...shared} />)
  expect(stackedRows()).toBe(4)
  rerender(<DataList {...shared} tableFrom={ON_WIDE_SCREENS} />)
  expect(stackedRows()).toBe(0)
  rerender(<DataList {...shared} tableFrom={506} />)
  expect(stackedRows()).toBe(4)
})
