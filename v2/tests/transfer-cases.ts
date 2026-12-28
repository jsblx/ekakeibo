import { update, type Draft, type DraftAction } from '../app/components/paymentDraft.ts'

/**
 * What a person can do in the drawer to a payment that is a side of a transfer, or has a part that is
 * one, and whether the transfer ends by it. The unit tests check that the drawer says so, and the
 * database tests save the same and check that it is true.
 */

/** The side, of 100.00 going out. In a split payment there are two more parts: 103.00 together. */
export const SIDE = '-100.00'
export const FEE = '-1.00'
export const TIP = '-2.00'
export const WHOLE = '-103.00'

export interface TransferCase {
  name: string
  /** Where the side is among the parts. Without it, the payment is not split. */
  sideAt?: 0 | 1
  change: (draft: Draft, to: { account: string; category: string }) => Draft
  ends: boolean
  /** False for what the drawer does not save. */
  saves?: false
}

const after = (draft: Draft, ...actions: DraftAction[]) => actions.reduce(update, draft)
const edit = (fields: Extract<DraftAction, { type: 'edit' }>['fields']): DraftAction => ({ type: 'edit', fields })
/** The parts are numbered from 0 when the drawer opens. */
const part = (key: number, fields: Extract<DraftAction, { type: 'edit-part' }>['fields']): DraftAction => ({
  type: 'edit-part',
  key,
  fields,
})
const remove = (key: number): DraftAction => ({ type: 'remove-part', key })
const join: DraftAction = { type: 'join' }
const split: DraftAction = { type: 'split' }

const unsplit: TransferCase[] = [
  { name: 'nothing', change: (draft) => draft, ends: false },
  {
    name: 'the name, day, note and category',
    change: (draft, { category }) =>
      after(draft, edit({ description: 'Sent', date: '2030-06-11', note: 'For the trip', categoryId: category })),
    ends: false,
  },
  { name: 'the same amount written with fewer decimals', change: (draft) => after(draft, edit({ amount: '100' })), ends: false },
  { name: 'the same amount written with a comma', change: (draft) => after(draft, edit({ amount: ' 100,0 ' })), ends: false },
  { name: 'the amount', change: (draft) => after(draft, edit({ amount: '100.01' })), ends: true },
  { name: 'the direction', change: (draft) => after(draft, edit({ direction: 'in' })), ends: true },
  { name: 'the account', change: (draft, { account }) => after(draft, edit({ accountId: account })), ends: true },
  { name: 'the amount, taken away', change: (draft) => after(draft, edit({ amount: '' })), ends: true, saves: false },
  { name: 'the amount, to what is none', change: (draft) => after(draft, edit({ amount: '1oo' })), ends: true, saves: false },
  {
    name: 'the amount, direction and account, and all of them back',
    change: (draft, { account }) =>
      after(
        draft,
        edit({ amount: '5', direction: 'in', accountId: account }),
        edit({ amount: draft.amount, direction: draft.direction, accountId: draft.accountId }),
      ),
    ends: false,
  },
]

const ofPart = (sideAt: 0 | 1): TransferCase[] => {
  const fee = sideAt === 0 ? 1 : 0
  const cases: Omit<TransferCase, 'sideAt'>[] = [
    { name: 'nothing', change: (draft) => draft, ends: false },
    {
      name: 'the name, day, notes and category',
      change: (draft, { category }) =>
        after(
          draft,
          edit({ description: 'Sent', date: '2030-06-11', note: 'For the trip' }),
          part(sideAt, { note: 'To the jar', categoryId: category }),
        ),
      ends: false,
    },
    {
      name: 'the same amounts written differently',
      change: (draft) => after(draft, edit({ amount: '103' }), part(sideAt, { amount: '100,0' })),
      ends: false,
    },
    {
      name: 'the amount of another part',
      change: (draft) => after(draft, edit({ amount: '104.00' }), part(fee, { amount: '2.00' })),
      ends: false,
    },
    {
      name: 'the amount of the side',
      change: (draft) => after(draft, edit({ amount: '102.99' }), part(sideAt, { amount: '99.99' })),
      ends: true,
    },
    { name: 'the amount of the side, taken away', change: (draft) => after(draft, part(sideAt, { amount: '' })), ends: true, saves: false },
    { name: 'the direction', change: (draft) => after(draft, edit({ direction: 'in' })), ends: true },
    { name: 'the account', change: (draft, { account }) => after(draft, edit({ accountId: account })), ends: true },
    { name: 'the side, removed', change: (draft) => after(draft, remove(sideAt), edit({ amount: '3.00' })), ends: true },
    { name: 'another part, removed', change: (draft) => after(draft, remove(fee), edit({ amount: '102.00' })), ends: false },
    { name: 'a part more', change: (draft) => after(draft, edit({ amount: '110' }), { type: 'add-part' }, { type: 'put-rest', currency: 'CAD' }), ends: false },
    { name: 'the parts, joined', change: (draft) => after(draft, join), ends: true },
    { name: 'the parts, joined and split again', change: (draft) => after(draft, join, split), ends: false },
    {
      name: 'the parts, joined and split again, and then the amount of the side',
      change: (draft) => after(draft, join, split, edit({ amount: '104.00' }), part(sideAt, { amount: '101.00' })),
      ends: true,
    },
    {
      // The first part is the one that stays, and it is what it was.
      name: 'the parts, joined to the amount that the side has',
      change: (draft) => after(draft, join, edit({ amount: '100.00' })),
      ends: sideAt !== 0,
    },
    {
      name: 'amount and account, and both back',
      change: (draft, { account }) =>
        after(
          draft,
          edit({ accountId: account }),
          part(sideAt, { amount: '7' }),
          edit({ accountId: draft.accountId }),
          part(sideAt, { amount: '100.00' }),
        ),
      ends: false,
    },
  ]
  return cases.map((one) => ({ ...one, sideAt }))
}

export const transferCases: TransferCase[] = [...unsplit, ...ofPart(0), ...ofPart(1)]

export const caseTitle = ({ name, sideAt, ends }: TransferCase) =>
  `${sideAt === undefined ? 'a payment' : `part ${sideAt + 1}`}, changing ${name}: ${ends ? 'ends' : 'stays'}`
