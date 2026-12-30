// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { AmountRows, KeyFigures, MiniBars, Section } from '../../app/components/GraphPage.tsx'

afterEach(cleanup)

test('a section has a short heading over what it holds', () => {
  render(
    <Section title="Month by month">
      <p>Inside</p>
    </Section>,
  )
  expect(within(screen.getByRole('heading', { name: 'Month by month' }).parentElement!).getByText('Inside')).toBeTruthy()
})

test('rows show each amount with its symbol, C$ for CAD, and a minus on what went out', () => {
  render(
    <AmountRows
      columns={['In', 'Out', 'Kept']}
      rows={[
        { label: 'Jan', amounts: ['4200.00', '-3150.25', '1049.75'].map((amount) => ({ amount, currency: 'CAD' })) },
        { label: 'Feb', on: true, amounts: ['900.00', '-1000.50', '-100.50'].map((amount) => ({ amount, currency: 'USD' })) },
      ]}
    />,
  )
  expect(screen.getAllByRole('columnheader').map((one) => one.textContent)).toEqual(['In', 'Out', 'Kept'])
  const cells = (name: string) =>
    within(screen.getByRole('row', { name: new RegExp(`^${name}`) }))
      .getAllByRole('cell')
      .map((one) => one.textContent)
  expect(cells('Jan')).toEqual(['C$4,200.00', '-C$3,150.25', 'C$1,049.75'])
  expect(cells('Feb')).toEqual(['$900.00', '-$1,000.50', '-$100.50'])
})

test('key figures are a small label over an amount', () => {
  render(
    <KeyFigures
      figures={[
        { label: 'In', money: { amount: '4200.00', currency: 'CAD' } },
        { label: 'Out', money: { amount: '-3150.25', currency: 'CAD' } },
      ]}
    />,
  )
  expect(screen.getByText('In').nextElementSibling!.textContent).toBe('C$4,200.00')
  expect(screen.getByText('Out').nextElementSibling!.textContent).toBe('-C$3,150.25')
})

test('the small bars have a bar for each month, mark the month shown and write its amount', () => {
  const months = [
    { month: '2030-01', amount: '100.00' },
    { month: '2030-02', amount: '-50.00' },
    { month: '2030-03', amount: '25.00' },
  ]
  const { container, rerender } = render(<MiniBars title="Kept" currency="CAD" months={months} month="2030-02" />)
  const bars = [...container.querySelectorAll<HTMLElement>('[data-month]')]
  expect(bars.map((one) => one.dataset.month)).toEqual(['2030-01', '2030-02', '2030-03'])
  expect(bars.filter((one) => one.className).map((one) => one.dataset.month)).toEqual(['2030-02'])
  expect(screen.getByText('Kept').nextElementSibling!.textContent).toBe('-C$50.00')
  // Its own scale: from the lowest to the highest, with the line where zero is.
  expect(container.querySelector<HTMLElement>('[data-zero]')!.style.top).toBe('67%')
  expect(bars.map((one) => one.querySelector('i')!.style.height)).toEqual(['67%', '33%', '17%'])

  // With nothing below zero there is no line, and the largest takes the whole height.
  rerender(<MiniBars title="In" currency="CAD" months={months.map((one) => ({ ...one, amount: '10.00' }))} month="2030-03" />)
  expect(container.querySelector('[data-zero]')).toBeNull()
  expect(container.querySelector<HTMLElement>('[data-month] i')!.style.height).toBe('100%')
})

const heights = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>('[data-month] i')].map((one) => parseInt(one.style.height))

test('small bars of amounts that are all alike and on one side of zero rise from a cut base, which is marked', () => {
  const months = ['4600.00', '4700.00', '5200.00'].map((amount, i) => ({ month: `2030-0${i + 1}`, amount }))
  const { container, rerender } = render(<MiniBars title="Income" currency="CAD" months={months} month="2030-03" />)
  const graph = screen.getByRole('img', { name: /^Income in each month/ })
  expect(graph.hasAttribute('data-cut')).toBe(true)
  expect(graph.getAttribute('aria-label')).toBe('Income in each month; the scale starts at C$4,510.00, not at zero')
  expect(container.querySelector('[data-scale-cut]')!.textContent).toBe('from C$4,510.00')
  expect(container.querySelector('[data-zero]')).toBeNull()
  // From zero they would be 88, 90 and 100 percent high.
  expect(heights(container)).toEqual([12, 25, 92])

  // What went out: the more, the higher, and the base keeps its minus.
  rerender(<MiniBars out title="Spending" currency="CAD" months={months.map((one) => ({ ...one, amount: `-${one.amount}` }))} month="2030-03" />)
  expect(screen.getByRole('img', { name: 'Spending in each month; the scale starts at -C$4,510.00, not at zero' })).toBeTruthy()
  expect(container.querySelector('[data-scale-cut]')!.textContent).toBe('from -C$4,510.00')
  expect(heights(container)).toEqual([12, 25, 92])
})

test('small bars on both sides of zero keep their zero line and are not cut', () => {
  const months = ['900.00', '-100.00', '1000.00'].map((amount, i) => ({ month: `2030-0${i + 1}`, amount }))
  const { container } = render(<MiniBars title="Kept" currency="CAD" months={months} month="2030-03" />)
  const graph = screen.getByRole('img', { name: 'Kept in each month' })
  expect(graph.hasAttribute('data-cut')).toBe(false)
  expect(container.querySelector('[data-scale-cut]')).toBeNull()
  expect(container.querySelector<HTMLElement>('[data-zero]')!.style.top).toBe('91%')
  expect(heights(container)).toEqual([82, 9, 91])
})
