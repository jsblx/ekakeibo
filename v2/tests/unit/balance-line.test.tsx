// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { BalanceLine, type BalancePoint } from '../../app/components/BalanceGraph.tsx'

afterEach(cleanup)

const points = (...amounts: string[]): BalancePoint[] =>
  amounts.map((amount, i) => ({ amount, name: `M${i + 1}`, when: `at the end of M${i + 1}` }))

function show(...amounts: string[]) {
  const all = points(...amounts)
  render(<BalanceLine points={all} currency="CAD" year="2030" at={all.length - 1} onRead={() => undefined} />)
  const graph = screen.getByRole('img', { name: /^Money in CAD accounts/ })
  const ys = graph
    .querySelector('path')!
    .getAttribute('d')!
    .slice(1)
    .split('L')
    .map((place) => Number(place.split(' ')[1]))
  return { graph, ys, mark: document.querySelector('[data-scale-cut]') }
}

test('the line of amounts above zero is zoomed in on, and marked as not starting at zero', () => {
  const { graph, ys, mark } = show('5000.00', '4500.00', '6500.00')
  expect(graph.hasAttribute('data-cut')).toBe(true)
  expect(graph.getAttribute('aria-label')).toMatch(/M3 6,500\.00; the scale starts at C\$4,200\.00, not at zero$/)
  expect(mark?.textContent).toBe('from C$4,200.00')
  expect(mark?.querySelector('svg')).not.toBeNull()
  // The line uses most of the height that it has, with room below and above.
  expect(ys[1]! - ys[2]!).toBeGreaterThan(35)
  expect(Math.min(...ys)).toBeGreaterThan(12)
  expect(Math.max(...ys)).toBeLessThan(66)
})

test('a line that crosses zero has zero on its scale and no mark', () => {
  const { graph, ys, mark } = show('-200.00', '300.00', '100.00')
  expect(graph.hasAttribute('data-cut')).toBe(false)
  expect(graph.getAttribute('aria-label')).not.toContain('scale')
  expect(mark).toBeNull()
  expect(ys).toEqual([70, 12, 35.2])
})

test('a line that never moved runs through the middle, without a mark', () => {
  const { graph, ys, mark } = show('750.00', '750.00')
  expect(graph.hasAttribute('data-cut')).toBe(false)
  expect(mark).toBeNull()
  expect(ys).toEqual([41, 41])
})
