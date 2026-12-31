import type { ChangeEvent, ComponentProps } from 'react'
import { groupAmount } from '../data/money.ts'

/** Where the cursor stands after so many characters that are not separators. */
function placeAfter(text: string, characters: number): number {
  let place = 0
  for (let passed = 0; passed < characters && place < text.length; place++) if (text[place] !== ',') passed++
  return place
}

interface Props extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'type'> {
  /** What was typed, without separators. */
  value: string
  onChange: (value: string) => void
}

/** A field for an amount of money. It shows the thousands separated while its value stays the plain number. */
export function AmountInput({ value, onChange, ...rest }: Props) {
  function change(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target
    const end = input.selectionStart ?? input.value.length
    let before = input.value.slice(0, end)
    // Phones in some languages type a comma for the decimal point.
    if ((event.nativeEvent as InputEvent).data === ',') before = `${before.slice(0, -1)}.`
    before = before.replaceAll(',', '')
    let after = input.value.slice(end).replaceAll(',', '')
    // A delete that took only a separator takes the digit next to it too, or the key would delete nothing.
    const kind = (event.nativeEvent as InputEvent).inputType ?? ''
    if (kind.startsWith('delete') && before + after === value) {
      if (kind.endsWith('Forward')) after = after.slice(1)
      else before = before.slice(0, -1)
    }
    const plain = before + after
    // Written here and not only on the next render, which does not come when only a separator was deleted.
    input.value = groupAmount(plain)
    const place = placeAfter(input.value, before.length)
    input.setSelectionRange(place, place)
    onChange(plain)
  }
  return <input {...rest} value={groupAmount(value)} onChange={change} />
}
