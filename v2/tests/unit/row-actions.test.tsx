// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DataList, toEntries, type Column } from '../../app/components/DataList.tsx'
import { HOLD_MS } from '../../app/components/useHold.ts'

interface Line {
  id: string
}

const onEdit = vi.fn<(id: string) => void>()
const onStar = vi.fn<(id: string) => void>()
const columns: Column<Line>[] = [
  { header: 'Name', width: '1fr', phone: 'title', cell: (line) => line.id },
  { header: 'Amount', width: '100px', phone: 'value', cell: () => 'CAD 1.00' },
]
const entries = toEntries([{ id: 'Coffee' }, { id: 'Rent' }])

const list = () =>
  render(
    <DataList
      label="Lines"
      columns={columns}
      entries={entries}
      emptyText="Nothing"
      rowOf={(line) => ({
        name: line.id,
        about: 'CAD 1.00',
        facts: [['Spent', `${line.id} money`]],
        actions: [
          { label: 'Edit', onSelect: () => onEdit(line.id) },
          { label: 'Add to favourites', onSelect: () => onStar(line.id) },
        ],
      })}
    />,
  )

const row = (name: string) => screen.getByRole('button', { name })
const menu = (name: string) => screen.queryByRole('dialog', { name: `Actions for ${name}` })

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  // jsdom does not open dialogs.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  onEdit.mockClear()
  onStar.mockClear()
})

// The first test: the hint comes once while the app is open.
test('a tap opens the details, and says once that holding does more', () => {
  list()
  expect(screen.queryByText('Coffee money')).toBeNull()

  fireEvent.click(row('Coffee'), { detail: 1 })
  expect(screen.getByText('Coffee money')).toBeTruthy()
  expect(row('Coffee').getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('status').textContent).toBe('Hold a row for its actions')
  act(() => void vi.advanceTimersByTime(3000))
  expect(screen.queryByRole('status')).toBeNull()

  // One row is open at a time, and a second tap closes it.
  fireEvent.click(row('Rent'), { detail: 1 })
  expect(screen.queryByText('Coffee money')).toBeNull()
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.click(row('Rent'), { detail: 1 })
  expect(screen.queryByText('Rent money')).toBeNull()
  expect(menu('Rent')).toBeNull()
})

test('a finger that rests on a row opens its actions, and the click after it does nothing', () => {
  list()
  fireEvent.pointerDown(row('Coffee'), { button: 0, clientX: 10, clientY: 10 })
  act(() => void vi.advanceTimersByTime(HOLD_MS - 1))
  expect(menu('Coffee')).toBeNull()
  act(() => void vi.advanceTimersByTime(1))
  expect(menu('Coffee')).toBeTruthy()

  fireEvent.pointerUp(row('Coffee'))
  fireEvent.click(row('Coffee'), { detail: 1 })
  expect(screen.queryByText('Coffee money')).toBeNull()

  fireEvent.click(within(menu('Coffee')!).getByRole('button', { name: 'Edit' }))
  expect(onEdit).toHaveBeenCalledWith('Coffee')
  expect(menu('Coffee')).toBeNull()
})

test('a finger that moves or lifts soon is not holding', () => {
  list()
  // jsdom gives a pointer event no position of its own.
  const pointer = (type: string, y: number) =>
    fireEvent(row('Coffee'), new MouseEvent(type, { bubbles: true, button: 0, clientX: 10, clientY: y }))
  pointer('pointerdown', 10)
  pointer('pointermove', 40)
  act(() => void vi.advanceTimersByTime(HOLD_MS * 2))
  expect(menu('Coffee')).toBeNull()

  pointer('pointerdown', 10)
  pointer('pointerup', 10)
  act(() => void vi.advanceTimersByTime(HOLD_MS * 2))
  expect(menu('Coffee')).toBeNull()
})

test('the keyboard opens the actions with Shift + Enter or the menu key', () => {
  list()
  expect(row('Coffee').getAttribute('aria-keyshortcuts')).toBe('Shift+Enter')
  fireEvent.keyDown(row('Coffee'), { key: 'Enter', shiftKey: true })
  expect(menu('Coffee')).toBeTruthy()
  expect(document.activeElement).toBe(row('Coffee'))
  fireEvent(menu('Coffee')!, new Event('cancel', { cancelable: true }))
  expect(menu('Coffee')).toBeNull()

  fireEvent.contextMenu(row('Rent'))
  expect(menu('Rent')).toBeTruthy()
})

test('the menu of a row stands apart from the list, and its entries work', () => {
  list()
  fireEvent.contextMenu(row('Rent'))
  expect(menu('Rent')!.parentElement).toBe(document.body)
  fireEvent.click(within(menu('Rent')!).getByRole('button', { name: 'Edit' }))
  expect(onEdit).toHaveBeenCalledExactlyOnceWith('Rent')
  expect(menu('Rent')).toBeNull()
})

test('a screen reader finds a button for the actions, which needs no holding', () => {
  list()
  const button = screen.getByRole('button', { name: 'Actions for Rent' })
  // The tab key goes from row to row, not through these as well.
  expect(button.tabIndex).toBe(-1)
  fireEvent.click(button)
  fireEvent.click(within(menu('Rent')!).getByRole('button', { name: 'Add to favourites' }))
  expect(onStar).toHaveBeenCalledWith('Rent')
  // The row says what it amounts to.
  expect(document.getElementById(row('Rent').getAttribute('aria-describedby')!)!.textContent).toBe('CAD 1.00')
})

test('a list that is answered one row at a time has its first row open, and then the next one', () => {
  const answered = vi.fn<(id: string) => void>()
  const view = (ids: string[]) => (
    <DataList
      label="Pairs"
      columns={columns}
      entries={toEntries(ids.map((id) => ({ id })))}
      emptyText="Nothing"
      openFirst
      rowOf={(line) => ({
        name: line.id,
        facts: [['Out', `${line.id} money`]],
        actions: [{ label: 'Pair', onSelect: () => answered(line.id) }],
      })}
    />
  )
  const open = () => screen.queryAllByText(/ money$/).map((fact) => fact.textContent)
  const { rerender } = render(view(['First', 'Second', 'Third']))
  expect(open()).toEqual(['First money'])

  // One at a time, and it can be closed.
  fireEvent.click(row('Second'))
  expect(open()).toEqual(['Second money'])
  fireEvent.click(row('Second'))
  expect(open()).toEqual([])

  fireEvent.keyDown(row('First'), { key: 'Enter', shiftKey: true })
  fireEvent.click(screen.getByRole('button', { name: 'Pair' }))
  expect(answered).toHaveBeenCalledWith('First')
  rerender(view(['Second', 'Third']))
  expect(open()).toEqual(['Second money'])
})
