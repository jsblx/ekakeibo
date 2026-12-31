// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useCurrencyChoice } from '../../app/components/currency.ts'
import { Money } from '../../app/components/Money.tsx'
import { Figure, FilterLine, Hero, PageHeader, UnderFigure } from '../../app/components/Page.tsx'
import styles from '../../app/components/Page.module.css'
import { ChoiceList } from '../../app/components/Sheet.tsx'
import { splitMoney, type Currency } from '../../app/data/money.ts'

beforeEach(() => {
  // jsdom does not open dialogs.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
afterEach(cleanup)

function Header({ onClear = () => undefined }: { onClear?: () => void }) {
  const [text, setText] = useState('')
  const [account, setAccount] = useState('')
  return (
    <PageHeader
      title="Transactions"
      choice={{
        label: 'Account',
        value: account || 'All accounts',
        title: 'Which account?',
        options: (close) => (
          <ChoiceList
            options={[{ id: 'Pocket', label: 'Pocket' }]}
            selected={account}
            onChoose={(id) => {
              setAccount(id)
              close()
            }}
          />
        ),
      }}
      search={{ label: 'Search descriptions', value: text, onChange: setText }}
      filter={{ active: ['Transit'], onClear, children: <p>The filters</p> }}
    />
  )
}

const header = (onClear?: () => void) => render(<Header onClear={onClear} />, { wrapper: MemoryRouter })

test('what a page shows one of is chosen in its title', () => {
  header()
  fireEvent.click(screen.getByRole('button', { name: 'Account: All accounts. Change' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Which account?' })).getByRole('button', { name: 'Pocket' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: 'Account: Pocket. Change' })).toBeTruthy()
})

test('search takes over the header, which keeps its heading, until it is cancelled', () => {
  header()
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  const field = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search descriptions' })
  expect(document.activeElement).toBe(field)
  expect(screen.getByRole('heading', { level: 1, name: 'Transactions' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull()

  fireEvent.change(field, { target: { value: 'bus' } })
  expect(field.value).toBe('bus')
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('searchbox')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  expect(screen.getByRole<HTMLInputElement>('searchbox').value).toBe('')
})

test('filters rise in a sheet, and a line says which are on', () => {
  const onClear = vi.fn()
  header(onClear)
  expect(screen.getByText('Showing: Transit')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  expect(onClear).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  expect(within(screen.getByRole('dialog', { name: 'Filter' })).getByText('The filters')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('one button opens the search field, with the filter beside it', () => {
  const filter = { active: ['Transit'], onClear: () => undefined, children: <p>The filters</p> }
  render(
    <PageHeader
      title="Transactions"
      combine
      search={{ label: 'Search descriptions', value: '', onChange: () => undefined }}
      filter={filter}
    />,
  )
  expect(screen.queryByRole('button', { name: 'Search' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Search and filter' }))
  expect(screen.getByRole('searchbox', { name: 'Search descriptions' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  expect(within(screen.getByRole('dialog', { name: 'Filter' })).getByText('The filters')).toBeTruthy()
})

test('the line of the filters comes after the figure, so the header and the figure stay one', () => {
  const filter = { active: ['Transit'], onClear: () => undefined, children: null }
  const order = () =>
    [...document.querySelectorAll('[data-hero], span')]
      .map((element) => element.textContent)
      .filter((text) => text === 'The figure' || text?.startsWith('Showing'))

  const { unmount } = render(
    <PageHeader title="Budgets" filter={filter}>
      <Hero>The figure</Hero>
    </PageHeader>,
    { wrapper: MemoryRouter },
  )
  expect(order()).toEqual(['The figure', 'Showing: Transit'])
  unmount()

  // A page that draws its figure away from its header puts the line under the figure from there.
  render(
    <>
      <PageHeader title="Reports" filter={{ ...filter, lineUnderFigure: true }} />
      <UnderFigure value={<FilterLine {...filter} />}>
        <Hero>The figure</Hero>
      </UnderFigure>
    </>,
    { wrapper: MemoryRouter },
  )
  expect(order()).toEqual(['The figure', 'Showing: Transit'])
})

test('the one figure names its currency, and offers the others where there are any', () => {
  const onCurrency = vi.fn()
  const figures = [{ money: { amount: '-1250.50', currency: 'CAD' as Currency }, signed: true, words: 'net' }]
  const { rerender } = render(<Figure figures={figures} currencies={['CAD']} onCurrency={onCurrency} />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(document.querySelector('dd')!.textContent).toBe('-C$1,250.50')

  rerender(<Figure figures={figures} currencies={['CAD', 'PHP']} onCurrency={onCurrency} />)
  fireEvent.click(screen.getByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Currency' })).getByRole('button', { name: 'PHP' }))
  expect(onCurrency).toHaveBeenCalledWith('PHP')
})

/** A page whose currency is chosen at its figure and, while something is searched for, beside the field. */
function MoneyPage({ onSwipe, onCurrency = () => undefined }: { onSwipe?: (by: -1 | 1) => void; onCurrency?: () => void }) {
  const [text, setText] = useState('')
  const currencies: Currency[] = ['CAD', 'PHP']
  return (
    <PageHeader
      title="Budgets"
      search={{
        label: 'Search items',
        value: text,
        onChange: setText,
        currency: { currency: 'CAD', currencies, setCurrency: onCurrency },
      }}
    >
      {!text && (
        <Hero onSwipe={onSwipe}>
          <Figure
            figures={[{ money: { amount: '12.00', currency: 'CAD' }, words: 'left' }]}
            currencies={currencies}
            onCurrency={onCurrency}
          />
        </Hero>
      )}
    </PageHeader>
  )
}

const currencyButton = () => screen.getByRole('button', { name: 'Currency: CAD. Change' })

/** No sheet may take over the look or the gestures of the area its button stands in. */
function expectApartFromPage(dialog: HTMLElement) {
  expect(dialog.closest('[data-hero]')).toBeNull()
  expect(dialog.closest(`.${styles.bar}`)).toBeNull()
  expect(dialog.parentElement).toBe(document.body)
}

test.each(['the large figure', 'the search bar'])('the currency sheet opened from %s stands apart from it', (from) => {
  const onCurrency = vi.fn()
  render(<MoneyPage onCurrency={onCurrency} />, { wrapper: MemoryRouter })
  if (from === 'the search bar') {
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bus' } })
  }
  // The button itself is where it says, so that the check of the sheet means something.
  expect(currencyButton().closest(from === 'the search bar' ? `.${styles.bar}` : '[data-hero]')).toBeTruthy()
  fireEvent.click(currencyButton())
  const dialog = screen.getByRole('dialog', { name: 'Currency' })
  expectApartFromPage(dialog)
  fireEvent.click(within(dialog).getByRole('button', { name: 'PHP' }))
  expect(onCurrency).toHaveBeenCalledExactlyOnceWith('PHP')
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the sheets of a choice and of the filters stand apart from the page', () => {
  header()
  fireEvent.click(screen.getByRole('button', { name: 'Account: All accounts. Change' }))
  const choice = screen.getByRole('dialog', { name: 'Which account?' })
  expectApartFromPage(choice)
  fireEvent.click(within(choice).getByRole('button', { name: 'Pocket' }))
  expect(screen.getByRole('button', { name: 'Account: Pocket. Change' })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  const filter = screen.getByRole('dialog', { name: 'Filter' })
  expectApartFromPage(filter)
  fireEvent.click(within(filter).getByRole('button', { name: 'Done' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a sheet closed without choosing gives the focus back to the button that opened it', () => {
  // As a browser does it: only a dialog that is still in the document gives the focus back.
  const before = new Map<HTMLDialogElement, Element | null>()
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    before.set(this, document.activeElement)
    this.setAttribute('open', '')
    this.querySelector('button')?.focus()
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
    const opener = before.get(this)
    if (this.isConnected && opener instanceof HTMLElement) opener.focus()
  }
  render(<MoneyPage />, { wrapper: MemoryRouter })
  currencyButton().focus()
  fireEvent.click(currencyButton())
  const dialog = screen.getByRole('dialog', { name: 'Currency' })
  expect(dialog.contains(document.activeElement)).toBe(true)
  // Escape, as the browser reports it to a dialog.
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(currencyButton())
})

test('a finger moved sideways is a swipe on the green area, and none in the sheet opened from it', () => {
  const onSwipe = vi.fn()
  render(<MoneyPage onSwipe={onSwipe} />, { wrapper: MemoryRouter })
  const move = (on: Element, from: number, to: number) => {
    fireEvent.touchStart(on, { touches: [{ clientX: from, clientY: 20 }] })
    fireEvent.touchEnd(on, { changedTouches: [{ clientX: to, clientY: 24 }] })
  }
  fireEvent.click(currencyButton())
  move(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }), 200, 80)
  move(screen.getByRole('dialog'), 80, 200)
  expect(onSwipe).not.toHaveBeenCalled()

  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
  move(screen.getByText('left'), 200, 80)
  expect(onSwipe).toHaveBeenCalledExactlyOnceWith(1)
  move(document.querySelector('[data-hero]')!, 80, 200)
  expect(onSwipe).toHaveBeenCalledTimes(2)
  expect(onSwipe).toHaveBeenLastCalledWith(-1)
})

test('a page shows one currency: the chosen one while it has something, else the first that has', () => {
  const { result, rerender } = renderHook(({ available }) => useCurrencyChoice(available), {
    initialProps: { available: ['USD', 'PHP', 'CAD', 'PHP'] as Currency[] },
  })
  expect(result.current.currencies).toEqual(['CAD', 'PHP', 'USD'])
  expect(result.current.currency).toBe('CAD')
  act(() => result.current.turn(-1))
  expect(result.current.currency).toBe('USD')
  // A search that only matches in another currency shows that one, and the choice comes back after it.
  rerender({ available: ['PHP'] })
  expect(result.current.currency).toBe('PHP')
  rerender({ available: ['CAD', 'USD'] })
  expect(result.current.currency).toBe('USD')
})

test('an amount shown without its code still says it to a screen reader', () => {
  const money = { amount: '-7.42', currency: 'CAD' as Currency }
  const [sign, code, number] = splitMoney(money)
  expect([sign, code.trim(), number]).toEqual(['-', 'C$', '7.42'])
  expect(splitMoney({ amount: '7.42', currency: 'PHP' }, { signed: true })[0]).toBe('+')

  const { container } = render(<Money once money={money} />)
  expect(container.textContent).toBe('-C$7.42')
  expect(screen.getByText('C$').className).toContain('unseen')
})
