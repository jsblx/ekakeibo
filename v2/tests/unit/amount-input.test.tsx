// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { AmountInput } from '../../app/components/AmountInput.tsx'
import { TextField } from '../../app/components/Fields.tsx'
import { groupAmount, readAmount } from '../../app/data/money.ts'

afterEach(cleanup)

test('the thousands of an amount that is being typed are separated', () => {
  expect(groupAmount('1234567.5')).toBe('1,234,567.5')
  expect(groupAmount('-1234.5678')).toBe('-1,234.5678')
  expect(groupAmount('1000.')).toBe('1,000.')
  expect(groupAmount('999')).toBe('999')
  expect(groupAmount('')).toBe('')
  expect(groupAmount('-')).toBe('-')
  expect(groupAmount('.5')).toBe('.5')
})

const saved = vi.fn<(value: string) => void>()

function Field({ start = '' }: { start?: string }) {
  const [value, setValue] = useState(start)
  return (
    <AmountInput
      aria-label="Amount"
      inputMode="decimal"
      value={value}
      onChange={(next) => {
        saved(next)
        setValue(next)
      }}
    />
  )
}

/** What the browser does when somebody types or deletes: the new text, and where the cursor then stands. */
function type(text: string, cursor = text.length, data?: string, inputType?: string) {
  const input = screen.getByLabelText<HTMLInputElement>('Amount')
  // Past the setter of React, as the browser writes it, so that React sees a change.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
  input.setSelectionRange(cursor, cursor)
  fireEvent.input(input, { data, inputType })
  return input
}

test('the field shows the separators and gives the plain number', () => {
  render(<Field />)
  let input = type('1')
  for (const text of ['12', '123', '1234']) input = type(text)
  expect(input.value).toBe('1,234')
  expect(saved).toHaveBeenLastCalledWith('1234')
  // Typed on after what the field shows.
  type('1,2345')
  type('12,345.')
  type('12,345.5')
  input = type('12,345.56', undefined, '6')
  expect(input.value).toBe('12,345.56')
  expect(saved).toHaveBeenLastCalledWith('12345.56')
  expect(readAmount('12345.56', 'CAD')).toBe('12345.56')
  expect(input.inputMode).toBe('decimal')
})

test('an amount that is there already is shown with separators, also below zero', () => {
  render(<Field start="-1234567.5" />)
  expect(screen.getByLabelText<HTMLInputElement>('Amount').value).toBe('-1,234,567.5')
})

test('the cursor stays where it was typed or deleted', () => {
  render(<Field start="1234" />)
  // A digit typed in the middle: 1,2|34 becomes 1,29|34.
  let input = type('1,2934', 4)
  expect(input.value).toBe('12,934')
  expect(input.selectionStart).toBe(4)
  // The digit before the cursor deleted: 12,9|34 becomes 12,|34.
  input = type('12,34', 3)
  expect(input.value).toBe('1,234')
  expect(input.selectionStart).toBe(3)
  // A separator deleted: it is back, and the cursor stands before it.
  input = type('1234', 1)
  expect(input.value).toBe('1,234')
  expect(input.selectionStart).toBe(1)
  // A minus typed in front.
  input = type('-1,234', 1)
  expect(input.value).toBe('-1,234')
  expect(input.selectionStart).toBe(1)
  expect(saved).toHaveBeenLastCalledWith('-1234')
})

test('a delete key next to a separator deletes the digit beyond it', () => {
  render(<Field start="1234567" />)
  // Backspace behind the first separator: 1,|234,567 becomes |234,567.
  let input = type('1234,567', 1, undefined, 'deleteContentBackward')
  expect(input.value).toBe('234,567')
  expect(input.selectionStart).toBe(0)
  expect(saved).toHaveBeenLastCalledWith('234567')
  // Delete before the separator: 234|,567 becomes 23,4|67.
  input = type('234567', 3, undefined, 'deleteContentForward')
  expect(input.value).toBe('23,467')
  expect(input.selectionStart).toBe(4)
  expect(saved).toHaveBeenLastCalledWith('23467')
  // A digit deleted as before: 23,46|7 becomes 2,34|7.
  input = type('23,47', 4, undefined, 'deleteContentBackward')
  expect(input.value).toBe('2,347')
  expect(input.selectionStart).toBe(4)
})

test('a comma typed on a phone is the decimal point', () => {
  render(<Field start="1234" />)
  const input = type('1,234,', undefined, ',')
  expect(input.value).toBe('1,234.')
  expect(saved).toHaveBeenLastCalledWith('1234.')
})

test('a field of a dialog separates only when it is for an amount', () => {
  const { rerender } = render(<TextField label="Amount" amount decimal value="2500000" onChange={() => undefined} />)
  expect(screen.getByLabelText<HTMLInputElement>('Amount').value).toBe('2,500,000')
  expect(screen.getByLabelText<HTMLInputElement>('Amount').inputMode).toBe('decimal')
  rerender(<TextField label="Amount" value="2500000" onChange={() => undefined} />)
  expect(screen.getByLabelText<HTMLInputElement>('Amount').value).toBe('2500000')
})
