// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { HOLD_MS } from '../../app/components/useHold.ts'
import type { AccountDetails, Group, Invitation } from '../../app/data/sharing-types.ts'
import { PersonContext } from '../../app/data/sharing.ts'
import Sharing from '../../app/routes/sharing.tsx'

const me = { id: 'me', name: 'Alex', email: 'alex@example.com' }

const household: Group = {
  id: 'g',
  name: 'Household',
  isManager: true,
  invitations: [],
  members: [
    { ...me, isManager: true },
    { id: 'one', name: 'Sam', email: 'sam.one@example.com', isManager: false },
    { id: 'two', name: 'Sam', email: 'sam.two@example.com', isManager: false },
  ],
}

const account = (values: Partial<AccountDetails>): AccountDetails => ({
  id: 'a',
  name: 'Sample chequing',
  currency: 'CAD',
  ownerId: 'me',
  isMine: true,
  ownerName: 'Alex',
  openingBalance: '0.00',
  balance: '12.50',
  shares: [],
  ...values,
})

const shared = account({
  shares: [
    { groupId: 'g', personId: 'one' },
    { groupId: 'g', personId: 'two' },
  ],
})
const alone = account({ id: 'b', name: 'Sample savings', currency: 'PHP', balance: '900.00' })
const theirs = account({
  id: 'c',
  name: 'Sample travel',
  currency: 'USD',
  ownerId: 'one',
  ownerName: 'Sam',
  isMine: false,
})

// jsdom has no layout, so every row is given a height, it cannot scroll and it does not open dialogs.
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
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
  vi.unstubAllGlobals()
})

async function show(accounts: AccountDetails[]) {
  const answers: Record<string, unknown> = { '/api/accounts': accounts, '/api/groups': [household], '/api/invitations': [] }
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(Response.json(answers[url] ?? [])))
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PersonContext value={{ person: me, refresh: () => Promise.resolve() }}>
        <MemoryRouter>
          <Sharing />
        </MemoryRouter>
      </PersonContext>
    </QueryClientProvider>,
  )
  return screen.findByRole('region', { name: 'Accounts' })
}

const words = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, ' ').trim()
const row = (name: string) => screen.getByRole('button', { name })
const tableRow = (name: string) => words(row(name).closest('[role="row"]'))
const facts = (name: string) =>
  [...row(name).closest('[role="row"]')!.querySelectorAll('dl > div')].map((fact) => [
    words(fact.querySelector('dt')),
    words(fact.querySelector('dd')),
  ])
const menu = (name: string) => screen.queryByRole('dialog', { name: `Actions for ${name}` })

function holdRow(name: string) {
  fireEvent.pointerDown(row(name), { button: 0, clientX: 10, clientY: 10 })
  act(() => void vi.advanceTimersByTime(HOLD_MS))
}

test('each account says who sees it or whom it belongs to, with its balance and currency', async () => {
  await show([shared, alone, theirs])
  expect(tableRow('Sample chequing')).toContain('You, Sam and Sam')
  expect(tableRow('Sample chequing')).toContain('CAD 12.50')
  expect(tableRow('Sample savings')).toContain('Only you')
  expect(tableRow('Sample savings')).toContain('PHP 900.00')
  expect(tableRow('Sample travel')).toContain('Belongs to Sam')
  expect(tableRow('Sample travel')).toContain('USD 12.50')
})

test('a tap shows the facts, with the email address of each person', async () => {
  await show([shared, alone, theirs])
  fireEvent.click(row('Sample chequing'), { detail: 1 })
  expect(facts('Sample chequing')).toEqual([
    ['Owner', 'you'],
    ['Sam (sam.one@example.com) can', 'set categories, add notes'],
    ['Sam (sam.two@example.com) can', 'set categories, add notes'],
  ])
  fireEvent.click(row('Sample savings'), { detail: 1 })
  expect(facts('Sample savings')).toEqual([
    ['Owner', 'you'],
    ['Shared with', 'nobody'],
  ])
  fireEvent.click(row('Sample travel'), { detail: 1 })
  expect(facts('Sample travel')).toEqual([
    ['Owner', 'Sam (sam.one@example.com)'],
    ['You can', 'set categories, add notes'],
  ])
})

test("holding one's own account offers exactly Share, Edit and Delete, which open the dialogs", async () => {
  await show([alone])
  for (const [action, dialog] of [
    ['Share', 'Share Sample savings'],
    ['Edit', 'Edit account'],
    ['Delete…', 'Delete account?'],
  ] as const) {
    holdRow('Sample savings')
    const actions = within(menu('Sample savings')!)
      .getAllByRole('button')
      .map(words)
    expect(actions).toEqual(['Share', 'Edit', 'Delete…'])
    fireEvent.click(within(menu('Sample savings')!).getByRole('button', { name: action }))
    expect(screen.getByRole('dialog', { name: dialog })).toBeTruthy()
    cleanup()
    await show([alone])
  }
})

test("another's account offers nothing, also when held", async () => {
  const region = await show([theirs])
  holdRow('Sample travel')
  fireEvent.contextMenu(row('Sample travel'))
  fireEvent.keyDown(row('Sample travel'), { key: 'Enter', shiftKey: true })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(within(region).queryByRole('button', { name: /Share|Edit|Delete|Actions/ })).toBeNull()
})

test('the header leads back to More and opens the dialog that adds an account', async () => {
  await show([alone])
  expect(screen.getByRole('link', { name: 'Back to More' }).getAttribute('href')).toBe('/more')
  fireEvent.click(screen.getByRole('button', { name: 'Add account' }))
  expect(screen.getByRole('dialog', { name: 'Add account' })).toBeTruthy()
})

test('says so when there are no accounts', async () => {
  const region = await show([])
  expect(within(region).getByText('No accounts yet.')).toBeTruthy()
})

const flat: Group = {
  id: 'f',
  name: 'Flat',
  isManager: false,
  invitations: [],
  members: [
    { id: 'one', name: 'Sam', email: 'sam.one@example.com', isManager: true },
    { ...me, isManager: false },
  ],
}

/** The page with these groups and invitations, and every request that changes something. */
async function showGroups(groups: Group[], invitations: Invitation[] = []) {
  const sent: string[] = []
  const answers: Record<string, unknown> = { '/api/accounts': [shared], '/api/groups': groups, '/api/invitations': invitations }
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (method !== 'GET') sent.push(`${method} ${url}`)
    return Promise.resolve(Response.json(answers[url] ?? {}))
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PersonContext value={{ person: me, refresh: () => Promise.resolve() }}>
        <MemoryRouter>
          <Sharing />
        </MemoryRouter>
      </PersonContext>
    </QueryClientProvider>,
  )
  await screen.findByRole('region', { name: 'Accounts' })
  return sent
}

const group = (name: string) => within(screen.getByRole('group', { name }))
/** The commands of a group: its buttons outside the list. */
const commands = (name: string) =>
  group(name)
    .getAllByRole('button')
    .filter((button) => !button.closest('[role="table"]'))
    .map(words)
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const settle = () => act(() => vi.advanceTimersByTimeAsync(50))

function holdIn(groupName: string, name: string) {
  fireEvent.pointerDown(group(groupName).getByRole('button', { name }), { button: 0, clientX: 10, clientY: 10 })
  act(() => void vi.advanceTimersByTime(HOLD_MS))
}
const actionsFor = (name: string) =>
  menu(name) &&
  within(menu(name)!)
    .getAllByRole('button')
    .map(words)

test('a manager gets Invite, Rename and Delete, and can remove a member but not a manager', async () => {
  const two = { ...household, members: [...household.members, { id: 'm', name: 'Robin', email: 'robin@example.com', isManager: true }] }
  const sent = await showGroups([two])
  expect(commands('Household')).toEqual([
    'Invite somebody to Household',
    'Rename group Household',
    'Delete group Household',
  ])
  holdIn('Household', 'Robin')
  expect(menu('Robin')).toBeNull()
  // One's own row offers nothing at all.
  expect(group('Household').queryByRole('button', { name: /Alex/ })).toBeNull()
  const sam = group('Household').getAllByRole('button', { name: 'Sam' })[0]!
  fireEvent.click(sam, { detail: 1 })
  expect(words(sam.closest('[role="row"]'))).toContain('RolememberSeesSample chequing')
  fireEvent.contextMenu(sam)
  expect(actionsFor('Sam')).toEqual(['Remove from group'])
  fireEvent.click(within(menu('Sam')!).getByRole('button', { name: 'Remove from group' }))
  const dialog = screen.getByRole('dialog', { name: 'Remove from group?' })
  await settle()
  expect(sent).toEqual([])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
  await settle()
  expect(sent).toEqual(['DELETE /api/groups/g/members/one'])
})

test('a member who does not manage gets only Leave, which asks first', async () => {
  const sent = await showGroups([flat])
  expect(commands('Flat')).toEqual(['Leave group Flat'])
  holdIn('Flat', 'Sam')
  expect(menu('Sam')).toBeNull()
  expect(group('Flat').queryByRole('button', { name: /Remove|Take back/ })).toBeNull()
  click('Leave group Flat')
  const dialog = screen.getByRole('dialog', { name: 'Leave group?' })
  await settle()
  expect(sent).toEqual([])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Leave' }))
  await settle()
  expect(sent).toEqual(['DELETE /api/groups/f/members/me'])
})

test('deleting a group asks first', async () => {
  const sent = await showGroups([household])
  click('Delete group Household')
  const dialog = screen.getByRole('dialog', { name: 'Delete group?' })
  await settle()
  expect(sent).toEqual([])
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await settle()
  expect(sent).toEqual(['DELETE /api/groups/g'])
})

test.each([
  ['Accept Flat', 'POST /api/invitations/i/accept'],
  ['Decline Flat', 'DELETE /api/invitations/i'],
])('%s sends the one request', async (button, request) => {
  const sent = await showGroups([], [{ id: 'i', groupName: 'Flat', invitedBy: 'Sam' }])
  click(button)
  await settle()
  expect(sent).toEqual([request])
})

test('holding an open invitation offers Take back, which sends the one request', async () => {
  const sent = await showGroups([{ ...household, invitations: [{ id: 'i', email: 'kim@example.com' }] }])
  expect(group('Household').getByText('Invited, not accepted yet')).toBeTruthy()
  holdIn('Household', 'kim@example.com')
  expect(actionsFor('kim@example.com')).toEqual(['Take back'])
  fireEvent.click(within(menu('kim@example.com')!).getByRole('button', { name: 'Take back' }))
  await settle()
  expect(sent).toEqual(['DELETE /api/invitations/i'])
})

test.each([
  ['Sign out', 'POST /api/sign-out'],
  ['Sign out on all devices', 'POST /api/sign-out-everywhere'],
])('%s sends its request', async (button, request) => {
  const sent = await showGroups([household])
  click(button)
  await settle()
  expect(sent).toEqual([request])
})

test('says so when there are no groups, and still offers to add one and to rename oneself', async () => {
  await showGroups([])
  expect(screen.getByText(/^No groups yet/)).toBeTruthy()
  click('Add group')
  expect(screen.getByRole('dialog', { name: 'Add group' })).toBeTruthy()
  cleanup()
  await showGroups([])
  fireEvent.click(within(screen.getByRole('region', { name: 'You' })).getByRole('button', { name: 'Alex' }))
  fireEvent.click(within(menu('Alex')!).getByRole('button', { name: 'Rename' }))
  expect(screen.getByRole('dialog', { name: 'Your name' })).toBeTruthy()
})
