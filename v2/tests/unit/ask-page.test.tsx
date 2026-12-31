// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import { AskButton } from '../../app/components/AskButton.tsx'
import { DataContext } from '../../app/data/queries.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import { removeKey, saveKey } from '../../app/data/ask.ts'
import Ask from '../../app/routes/ask.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

test('a question goes out with the key and the sample books, and the answer is shown', async () => {
  const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(Response.json({ answer: 'Mostly rent: 1,500.00 CAD.' })),
  )
  vi.stubGlobal('fetch', fetched)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataContext value={createSampleSource({ today: '2030-06-15' })}>
        <MemoryRouter>
          <Ask />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>,
  )
  expect(screen.getByRole('heading', { name: 'Ask' })).toBeTruthy()
  expect(
    screen.getByText(/key stays on this device.*Sent to Anthropic.*latest transactions with their descriptions and notes.*accounts other people share with you/s),
  ).toBeTruthy()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }).disabled).toBe(true)

  fireEvent.change(screen.getByLabelText('Anthropic API key'), { target: { value: 'made-up-key' } })
  expect(localStorage.getItem('ekakeibo.anthropic-key')).toBe('made-up-key')
  fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'What did I spend most on last month?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))

  expect(await screen.findByText('Mostly rent: 1,500.00 CAD.')).toBeTruthy()
  const [url, init] = fetched.mock.calls[0]!
  expect(url).toBe('/api/ask')
  expect((init.headers as Record<string, string>)['X-Anthropic-Key']).toBe('made-up-key')
  const { question, context } = JSON.parse(init.body as string) as { question: string; context: string }
  expect(question).toBe('What did I spend most on last month?')
  const books = JSON.parse(context) as { accounts: { balance: string }[]; latestTransactions: unknown[]; cashFlowByCategory: unknown[] }
  expect(books.accounts[0]!.balance).toMatch(/\d/)
  expect(books.latestTransactions.length).toBeGreaterThan(10)
  expect(books.cashFlowByCategory).toHaveLength(4)

  fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
  expect(localStorage.getItem('ekakeibo.anthropic-key')).toBeNull()
})

test('the button to Ask is on the pages only while a key is saved, and opens Ask', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataContext value={createSampleSource({ today: '2030-06-15' })}>
        <MemoryRouter initialEntries={['/more']}>
          <Routes>
            <Route path="/more" element={<h1>More</h1>} />
            <Route path="/ask" element={<Ask />} />
          </Routes>
          <AskButton />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>,
  )
  const button = () => screen.queryByRole('link', { name: 'Ask' })
  expect(button()).toBeNull()

  // Saved elsewhere in the app, as the Ask page does: the button is there at once.
  act(() => saveKey('made-up-key'))
  fireEvent.click(button()!)
  expect(screen.getByLabelText('Question')).toBeTruthy()
  // Not on Ask itself.
  expect(button()).toBeNull()

  fireEvent.click(screen.getByRole('link', { name: 'Back to More' }))
  expect(button()).toBeTruthy()
  act(() => removeKey())
  expect(button()).toBeNull()
})
