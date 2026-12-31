import { expect, test } from 'vitest'
import { graphScale, placeOn } from '../../app/data/graph-scale.ts'
import { subtract } from '../../app/data/money.ts'

test('amounts above zero are zoomed in on, with 15% of their spread below and 10% above', () => {
  const scale = graphScale(['5000.00', '4500.00', '6500.00'])
  expect(subtract(scale.low, '4200')).toBe('0.0000')
  expect(subtract(scale.high, '6700')).toBe('0.0000')
  expect(scale.cut).toBe(true)
  expect(placeOn(scale, '4500.00')).toBe(12)
  expect(placeOn(scale, '6500.00')).toBe(92)
  expect(placeOn(scale, scale.low)).toBe(0)
  expect(placeOn(scale, scale.high)).toBe(100)
})

test('a scale whose margin would reach below zero starts at zero and is not cut', () => {
  const scale = graphScale(['10.00', '100.00'])
  expect(scale.low).toBe('0')
  expect(subtract(scale.high, '109')).toBe('0.0000')
  expect(scale.cut).toBe(false)
})

test('amounts on both sides of zero, or with a zero, keep zero on the scale and are not cut', () => {
  expect(graphScale(['-200.00', '300.00', '100.00'])).toEqual({ low: '-200.00', high: '300.00', cut: false })
  expect(graphScale(['0.00', '300.00'])).toEqual({ low: '0.00', high: '300.00', cut: false })
  const scale = graphScale(['-100.00', '300.00'])
  expect(placeOn(scale, '0')).toBe(25)
  expect(placeOn(scale, '300.00')).toBe(100)
})

test('amounts that are all the same give a scale without a height, not cut', () => {
  const scale = graphScale(['750.00', '750.00', '750.00'])
  expect(scale).toEqual({ low: '750.00', high: '750.00', cut: false })
  expect(placeOn(scale, '750.00')).toBe(0)
})
