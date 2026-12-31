import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { daysBetween } from '../app/data/dates.ts'
import { zip } from '../server/xlsx.ts'

/**
 * Builds a made-up snapshot of the sheet that V1 reads, as the .xlsx file that Google Sheets gives:
 * text in shared strings, dates as day numbers with a date format, formulas with their stored results.
 * Every name and amount is invented. The file is written at test time and never committed.
 */

/**
 * A cell: text (a shared string), `n` a number as it is stored, `date` a day with a date format,
 * `inline` text inside the cell, `formula` with its stored result, or `blank`: formatted but empty.
 */
type Cell =
  | string
  | { n: string; money?: true }
  | { date: string; builtIn?: true }
  | { inline: string }
  | { formula: string; text: string }
  | { formula: string; n: string }
  | { blank: true }
  | null

/** The places of the formats in styles.xml. */
const DATE = 1
const DATE_BUILT_IN = 2
const MONEY = 3

const day = (date: string): Cell => ({ date })
const money = (n: string): Cell => ({ n, money: true })
const month = (text: string): Cell => ({ formula: 'TEXT(A1,"yyyy-mm")', text })

/**
 * The accounts. The sheet does not say their currencies; the made-up owner means them so:
 * Maple Chequing and Maple Savings CAD, Manila Payroll PHP, Dollar Card USD, and Tokyo Wallet JPY,
 * which V2 does not handle.
 */
const ITEMIZATION: Cell[][] = [
  ['Date', 'Year-Month', 'Amount', 'Code', 'Description', 'Account', 'Checked'],
  [day('2030-01-02'), month('2030-01'), money('3200'), 'Inflow:Salary', 'Northwind Payroll', 'Maple Chequing', 'yes'],
  [day('2030-01-03'), month('2030-01'), money('-1450'), 'Outflow:Rent', 'Elm Street Flat', 'Maple Chequing'],
  [day('2030-01-05'), month('2030-01'), money('-84.37'), 'Outflow:Groceries', 'Corner Market', 'Maple Chequing'],
  [day('2030-01-15'), month('2030-01'), money('55000'), 'Inflow:Salary', 'Lakeside Studio', 'Manila Payroll'],
  [day('2030-01-20'), month('2030-01'), money('-2350.5'), 'Outflow:Groceries', 'Palengke Stall 12', 'Manila Payroll'],
  // An empty row that kept its formats.
  [{ blank: true }, null, { blank: true }],
  [day('2030-02-01'), month('2030-02'), money('-1450'), 'Outflow:Rent', 'Elm Street Flat', 'Maple Chequing'],
  [day('2030-02-09'), month('2030-02'), money('-42.1'), 'Outflow:Dining', { inline: 'Blue Door <Café> & Bar' }, 'Dollar Card'],
  // Stored with the noise of a double.
  [day('2030-02-14'), month('2030-02'), money('-12.340000000000001'), 'Outflow:Dining', 'Noodle Cart', 'Maple Chequing'],
  // Dates as text, month and year only.
  ['2/2030', '2030-02', money('4.05'), 'Inflow:Interest', 'Savings interest', 'Maple Savings'],
  ['3/2030', '2030-03', money('-600'), 'Outflow:Insurance', 'Harbour Mutual', 'Maple Chequing'],
  // No description.
  [day('2030-03-03'), month('2030-03'), money('-20'), 'Outflow:Groceries', null, 'Maple Chequing'],
  // No account.
  [day('2030-03-07'), month('2030-03'), money('-15.25'), 'Outflow:Dining', 'Pier Fish Fry'],
  // A code that Categories does not have.
  [day('2030-03-11'), month('2030-03'), money('-33'), 'Outflow:Mystery', 'Odd Shop', 'Dollar Card'],
  // An account in a currency V2 does not handle.
  [day('2030-03-18'), month('2030-03'), money('-1200'), 'Outflow:Dining', 'Ramen Counter', 'Tokyo Wallet'],
  [day('2030-04-01'), month('2030-04'), money('3200'), 'Inflow:Salary', 'Northwind Payroll', 'Maple Chequing'],
  [day('2030-04-02'), month('2030-04'), money('250'), 'Inflow:Salary', 'Side job', 'Dollar Card'],
  [day('2030-04-10'), month('2030-04'), money('1.5E-1'), 'Inflow:Interest', 'Savings interest', 'Maple Savings'],
]

const CATEGORIES: Cell[][] = [
  ['Code', 'Item', 'Category', 'Type'],
  ['Inflow:Salary', 'Salary', 'Income', 'Inflow'],
  ['Inflow:Interest', 'Interest', 'Income', 'Income'],
  ['Outflow:Rent', 'Rent', 'Housing', 'Outflow'],
  ['Outflow:Insurance', 'Insurance', 'Housing', 'Outflow'],
  ['Outflow:Groceries', 'Groceries', 'Living', 'Outflow'],
  ['Outflow:Dining', 'Dining', 'Leisure', 'Outflow'],
]

const computed = (n: string): Cell => ({ formula: 'SUM(1)', n })

const BUDGETS: Cell[][] = [
  ['Code', 'Category', 'Budget', 'Type', 'Budget To Date', 'Used', 'Remaining', 'Usage %'],
  ['Inflow:Salary', 'Income', money('3200'), 'Monthly', computed('3200'), computed('3200'), computed('0'), computed('100')],
  ['Outflow:Rent', 'Housing', money('1450'), 'Monthly', computed('1450'), computed('1450'), computed('0'), computed('100')],
  ['Outflow:Groceries', 'Living', money('400.5'), 'Monthly', computed('200.25'), computed('104.37'), computed('95.88'), computed('52.11985018726592')],
  ['Outflow:Insurance', 'Housing', money('600'), 'Yearly', computed('150'), computed('600'), computed('-450'), computed('400')],
  ['Outflow:Dining', 'Leisure', money('1800'), 'Yearly', computed('450'), computed('69.69'), computed('380.31'), computed('15.486666666666668')],
]

const NOTES: Cell[][] = [
  ['Date', 'Description', 'Amount', 'Category'],
  [{ date: '2030-02-20', builtIn: true }, 'Split dinner with Odette', money('-30'), 'Outflow:Dining'],
  [{ date: '2030-03-05', builtIn: true }, 'Refund still to come', money('18.99'), 'Outflow:Groceries'],
  // As V1's form adds it: the date as text.
  ['2030-03-21', 'Ask about the insurance bill', { n: '-600' }, 'Outflow:Insurance'],
]

const SCRATCH: Cell[][] = [
  ['Idea', 'Cost'],
  ['Balcony herbs', { n: '25' }],
]

const TABS: [name: string, rows: Cell[][]][] = [
  ['BudgetItemized', BUDGETS],
  ['Itemization', ITEMIZATION],
  ['Categories', CATEGORIES],
  ['Notes', NOTES],
  ['Scratch', SCRATCH],
]

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

const STYLES =
  `${XML}<styleSheet xmlns="${MAIN}">` +
  '<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy&quot;-&quot;mm&quot;-&quot;dd"/>' +
  '<numFmt numFmtId="165" formatCode="#,##0.00;[Red]\\-#,##0.00"/></numFmts>' +
  '<fonts count="1"><font><sz val="10"/><name val="Arial"/></font></fonts>' +
  '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>' +
  '<borders count="1"><border/></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4">' +
  [0, 164, 14, 165].map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('') +
  '</cellXfs></styleSheet>'

/** The made-up snapshot, as the bytes of the .xlsx file. */
export function madeUpSnapshot(): Promise<Buffer> {
  const strings: string[] = []
  const shared = (text: string) => {
    const index = strings.indexOf(text)
    return index >= 0 ? index : strings.push(text) - 1
  }

  function cellXml(cell: Cell, at: string) {
    if (cell === null) return ''
    if (typeof cell === 'string') return `<c r="${at}" t="s"><v>${shared(cell)}</v></c>`
    if ('blank' in cell) return `<c r="${at}" s="${MONEY}"/>`
    if ('inline' in cell) return `<c r="${at}" t="inlineStr"><is><t>${escape(cell.inline)}</t></is></c>`
    if ('date' in cell) {
      return `<c r="${at}" s="${cell.builtIn ? DATE_BUILT_IN : DATE}"><v>${daysBetween('1899-12-30', cell.date)}</v></c>`
    }
    if ('formula' in cell) {
      const formula = `<f>${escape(cell.formula)}</f>`
      return 'text' in cell
        ? `<c r="${at}" t="str">${formula}<v>${escape(cell.text)}</v></c>`
        : `<c r="${at}">${formula}<v>${cell.n}</v></c>`
    }
    return `<c r="${at}"${cell.money ? ` s="${MONEY}"` : ''}><v>${cell.n}</v></c>`
  }

  const sheets = TABS.map(([, rows]) => {
    const lines = rows.map((cells, row) => {
      const xml = cells.map((cell, column) => cellXml(cell, `${String.fromCharCode(65 + column)}${row + 1}`)).join('')
      return `<row r="${row + 1}">${xml}</row>`
    })
    return `${XML}<worksheet xmlns="${MAIN}"><sheetData>${lines.join('')}</sheetData></worksheet>`
  })

  const relation = (id: number, type: string, target: string) =>
    `<Relationship Id="rId${id}" Type="${RELATIONS}/${type}" Target="${target}"/>`
  return zip([
    [
      '[Content_Types].xml',
      `${XML}<Types xmlns="${PACKAGE}/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/></Types>',
    ],
    ['_rels/.rels', `${XML}<Relationships xmlns="${PACKAGE}/relationships">${relation(1, 'officeDocument', 'xl/workbook.xml')}</Relationships>`],
    [
      'xl/workbook.xml',
      `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets>` +
        TABS.map(([name], i) => `<sheet state="visible" name="${name}" sheetId="${i + 1}" r:id="rId${i + 3}"/>`).join('') +
        '</sheets></workbook>',
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${XML}<Relationships xmlns="${PACKAGE}/relationships">` +
        relation(1, 'styles', 'styles.xml') +
        relation(2, 'sharedStrings', 'sharedStrings.xml') +
        TABS.map((_, i) => relation(i + 3, 'worksheet', `worksheets/sheet${i + 1}.xml`)).join('') +
        '</Relationships>',
    ],
    ['xl/styles.xml', STYLES],
    ...sheets.map((xml, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, xml]),
    // After the sheets, which fill the list of strings.
    [
      'xl/sharedStrings.xml',
      `${XML}<sst xmlns="${MAIN}" count="${strings.length}" uniqueCount="${strings.length}">` +
        strings.map((text) => `<si><t>${escape(text)}</t></si>`).join('') +
        '</sst>',
    ],
  ])
}

/** Writes the made-up snapshot into a new temporary folder and gives its path. */
export async function writeMadeUpSnapshot(): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'ekakeibo-snapshot-')), 'made-up-sheet.xlsx')
  await writeFile(path, await madeUpSnapshot())
  return path
}
