// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ProblemPopup } from '../../app/components/ProblemPopup.tsx'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test('nothing is shown while nothing failed', () => {
  render(<ProblemPopup error={null} />)
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a failure is said in the pop-up over the page, goes away by itself, and the next one shows again', () => {
  const view = render(<ProblemPopup error={new Error('Too many requests.')} />)
  const alert = screen.getByRole('alert')
  expect(alert.textContent).toBe('Too many requests.')
  // The frame that lies over the page, not a paragraph in it.
  expect(alert.parentElement?.hasAttribute('data-popup')).toBe(true)

  act(() => void vi.advanceTimersByTime(5_000))
  expect(screen.getByRole('alert')).toBeTruthy()
  act(() => void vi.advanceTimersByTime(1_500))
  expect(screen.queryByRole('alert')).toBeNull()

  view.rerender(<ProblemPopup error={new Error('That did not work.')} />)
  expect(screen.getByRole('alert').textContent).toBe('That did not work.')
  view.rerender(<ProblemPopup error={null} />)
  expect(screen.queryByRole('alert')).toBeNull()
})
