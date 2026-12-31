import { useState } from 'react'
import { today } from '../data/dates.ts'
import { absolute, CURRENCIES, formatMoney, negate, readAmount, signOf, symbolOf, WRONG_AMOUNT } from '../data/money.ts'
import type { Project, ProjectEntry } from '../data/project-types.ts'
import { CurrencyOptions } from './BookDialogs.tsx'
import { SelectField, ToggleField } from './Controls.tsx'
import { Pair, RecordDialog, TextField } from './Fields.tsx'

export function ProjectDialog({
  project,
  onRemoved,
  onClose,
}: {
  project?: Project
  onRemoved?: () => void | Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState(project?.name ?? '')
  const [currency, setCurrency] = useState(project?.currency ?? CURRENCIES[0]!)
  const [otherCurrency, setOtherCurrency] = useState(project?.otherCurrency ?? CURRENCIES[1]!)
  const [budget, setBudget] = useState(project?.budget ?? '')
  return (
    <RecordDialog
      title={project ? 'Edit project' : 'Add project'}
      action="Save"
      read={() => {
        if (currency === otherCurrency) return 'Choose two different currencies.'
        const typed = budget.trim() ? readAmount(budget, currency) : null
        if (budget.trim() && typed === null) return WRONG_AMOUNT
        return {
          method: project ? 'PATCH' : 'POST',
          path: project ? `projects/${project.id}` : 'projects',
          body: { name, budget: typed, ...(project ? {} : { currency, otherCurrency }) },
        }
      }}
      remove={
        project && {
          title: 'Delete project?',
          text: `${project.name} is deleted with all its ${project.entries} entries. Your transactions stay. This cannot be undone.`,
          change: { method: 'DELETE', path: `projects/${project.id}` },
        }
      }
      onRemoved={onRemoved}
      onClose={onClose}
    >
      <TextField label="Name" maxLength={80} value={name} onChange={setName} />
      {!project && (
        <Pair>
          <SelectField label="Main currency" value={currency} onChange={setCurrency}>
            <CurrencyOptions />
          </SelectField>
          <SelectField label="Other currency" value={otherCurrency} onChange={setOtherCurrency}>
            <CurrencyOptions />
          </SelectField>
        </Pair>
      )}
      <TextField label={`Budget in ${currency} (optional)`} amount decimal required={false} value={budget} onChange={setBudget} />
    </RecordDialog>
  )
}

export function EntryDialog({
  project,
  entry,
  lastEntry,
  startRemoving,
  onClose,
}: {
  project: Project
  entry?: ProjectEntry
  startRemoving?: boolean
  /** Its rate is offered for a new entry, with the day it is from. */
  lastEntry?: ProjectEntry
  onClose: () => void
}) {
  const { currency, otherCurrency } = project
  const [date, setDate] = useState(() => entry?.date ?? today())
  const [description, setDescription] = useState(entry?.description ?? '')
  const [paidIn, setPaidIn] = useState(entry && !entry.isOther ? currency : otherCurrency)
  const [isRefund, setIsRefund] = useState(entry !== undefined && signOf(entry.amount) < 0)
  const [amount, setAmount] = useState(entry ? absolute(entry.amount) : '')
  const [rate, setRate] = useState(entry?.rate ?? lastEntry?.rate ?? '')
  const [rateDate, setRateDate] = useState(() => entry?.rateDate ?? lastEntry?.rateDate ?? today())

  return (
    <RecordDialog
      title={entry ? 'Edit entry' : 'Add entry'}
      action="Save"
      read={() => {
        const typed = readAmount(amount, paidIn)
        if (typed === null) return WRONG_AMOUNT
        return {
          method: entry ? 'PATCH' : 'POST',
          path: `projects/${project.id}/entries${entry ? `/${entry.id}` : ''}`,
          body: {
            date,
            description,
            amount: isRefund ? negate(typed) : typed,
            isOther: paidIn === otherCurrency,
            rate: rate.trim().replace(',', '.'),
            rateDate,
          },
        }
      }}
      remove={
        entry && {
          title: 'Delete entry?',
          text: `${entry.description}, ${formatMoney({ amount: negate(entry.amount), currency: entry.isOther ? otherCurrency : currency })}. This cannot be undone.`,
          change: { method: 'DELETE', path: `projects/${project.id}/entries/${entry.id}` },
        }
      }
      startRemoving={startRemoving}
      onClose={onClose}
    >
      <TextField label="Date" type="date" value={date} onChange={setDate} />
      <TextField label="Description" maxLength={200} value={description} onChange={setDescription} />
      <ToggleField
        label="Type"
        value={isRefund ? 'back' : 'cost'}
        onChange={(value) => setIsRefund(value === 'back')}
        options={[
          ['cost', 'Cost'],
          ['back', 'Money back'],
        ]}
      />
      <Pair>
        <TextField label="Amount" amount decimal value={amount} onChange={setAmount} />
        <ToggleField
          label="Paid in"
          value={paidIn}
          onChange={setPaidIn}
          options={[
            [otherCurrency, otherCurrency],
            [currency, currency],
          ]}
        />
      </Pair>
      <Pair>
        <TextField label={`${symbolOf(currency)}1 in ${symbolOf(otherCurrency)}`} decimal value={rate} onChange={setRate} />
        <TextField label="Rate of" type="date" value={rateDate} onChange={setRateDate} />
      </Pair>
    </RecordDialog>
  )
}
