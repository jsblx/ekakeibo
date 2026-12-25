import { describe, expect, test } from 'vitest'
import { writeWorkbook, type Sheet } from '../../server/xlsx.ts'
import { readWorkbook, unzip } from '../read-xlsx.ts'

const CAD = { code: 'CAD', decimals: 2 }
const sheet = (rows: Sheet['rows'], name = 'One'): Sheet => ({ name, header: ['A', 'B'], rows })

describe('the .xlsx writer', () => {
  test('writes each tab with its header, also without any rows', async () => {
    const file = await writeWorkbook([sheet([], 'First'), sheet([['x', 'y']], 'Second')], CAD)
    expect(readWorkbook(file)).toEqual({ First: [['A', 'B']], Second: [['A', 'B'], ['x', 'y']] })
    expect([...unzip(file).keys()]).toContain('[Content_Types].xml')
  })

  test('keeps money digit for digit, as a number with its currency', async () => {
    const file = await writeWorkbook([sheet([[{ money: '-1234567890123.45' }, { money: '0.10' }]])], CAD)
    const files = unzip(file)
    expect(files.get('xl/worksheets/sheet1.xml')).toContain('<c r="A2" s="2"><v>-1234567890123.45</v></c>')
    expect(files.get('xl/worksheets/sheet1.xml')).toContain('<c r="B2" s="2"><v>0.10</v></c>')
    expect(files.get('xl/styles.xml')).toContain('formatCode="#,##0.00 &quot;CAD&quot;"')
  })

  test('writes a date as a date of the spreadsheet, and leaves empty cells out', async () => {
    const file = await writeWorkbook([sheet([[{ date: '2030-03-01' }, null], ['', { number: '40.0' }]])], CAD)
    const xml = unzip(file).get('xl/worksheets/sheet1.xml')!
    // 1 March 2030, counted as Google Sheets and Excel do.
    expect(xml).toContain('<c r="A2" s="1"><v>47543</v></c>')
    expect(xml).not.toContain('r="B2"')
    expect(xml).not.toContain('r="A3"')
    expect(readWorkbook(file).One).toEqual([['A', 'B'], ['2030-03-01', ''], ['', '40.0']])
  })

  test('text is never a formula or markup, and what XML cannot hold is left out', async () => {
    const file = await writeWorkbook([sheet([['=1+1', ' <a & "b"> '], ['bad\u0000\uD800\uFFFF text', 'Ñ 😀']])], CAD)
    const xml = unzip(file).get('xl/worksheets/sheet1.xml')!
    expect(xml).not.toContain('<f>')
    expect(xml).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>')
    expect(readWorkbook(file).One!.slice(1)).toEqual([['=1+1', ' <a & "b"> '], ['bad text', 'Ñ 😀']])
  })
})
