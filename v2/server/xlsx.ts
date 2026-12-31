import { promisify } from 'node:util'
import { crc32, deflateRaw } from 'node:zlib'
import { daysBetween } from '../app/data/dates.ts'

/**
 * Writes an .xlsx file, which is a ZIP of XML files: only as much of the format as the export needs.
 * Text is always stored as text, so a description like "=1+1" is never a formula.
 */

/**
 * Money and numbers stay the decimal text that the database gave, digit for digit. A date is
 * "YYYY-MM-DD" and becomes a date of the spreadsheet. Null and "" leave the cell empty.
 */
export type Cell = string | { money: string } | { number: string } | { date: string } | null

export interface Sheet {
  name: string
  header: string[]
  rows: Cell[][]
}

/** The places of the formats in styles.xml. */
const DATE = 1
const MONEY = 2

/** What XML cannot hold at all, not even escaped. */
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu

const escape = (text: string) =>
  text.replace(NOT_XML, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

const columnName = (index: number) => String.fromCharCode(65 + index)

function cellXml(cell: Cell, at: string) {
  if (cell === null || cell === '') return ''
  if (typeof cell === 'string') {
    return `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${escape(cell)}</t></is></c>`
  }
  if ('money' in cell) return `<c r="${at}" s="${MONEY}"><v>${escape(cell.money)}</v></c>`
  if ('number' in cell) return `<c r="${at}"><v>${escape(cell.number)}</v></c>`
  // A spreadsheet counts the days from here.
  return `<c r="${at}" s="${DATE}"><v>${daysBetween('1899-12-30', cell.date)}</v></c>`
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006'
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

function sheetXml({ header, rows }: Sheet) {
  const lines = [header, ...rows].map((cells, row) => {
    const xml = cells.map((cell, column) => cellXml(cell, `${columnName(column)}${row + 1}`)).join('')
    return `<row r="${row + 1}">${xml}</row>`
  })
  const columns = `<cols><col min="1" max="${header.length}" width="18" customWidth="1"/></cols>`
  return `${XML}<worksheet xmlns="${MAIN}">${columns}<sheetData>${lines.join('')}</sheetData></worksheet>`
}

/** `code` and `decimals` are of the one currency that all money in the file is in. */
function stylesXml({ code, decimals }: { code: string; decimals: number }) {
  const money = `#,##0${decimals ? `.${'0'.repeat(decimals)}` : ''} "${code}"`
  const format = (id: number) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`
  return (
    `${XML}<styleSheet xmlns="${MAIN}">` +
    `<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="${escape(money)}"/></numFmts>` +
    '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="3">${format(0)}${format(164)}${format(165)}</cellXfs>` +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'
  )
}

function parts(sheets: Sheet[], currency: { code: string; decimals: number }): [name: string, content: string][] {
  const relation = (id: number, type: string, target: string) =>
    `<Relationship Id="rId${id}" Type="${RELATIONS}/${type}" Target="${target}"/>`
  const override = (part: string, type: string) => `<Override PartName="/xl/${part}" ContentType="${TYPE}.${type}+xml"/>`
  return [
    [
      '[Content_Types].xml',
      `${XML}<Types xmlns="${PACKAGE}/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        override('workbook.xml', 'sheet.main') +
        override('styles.xml', 'styles') +
        sheets.map((_, i) => override(`worksheets/sheet${i + 1}.xml`, 'worksheet')).join('') +
        '</Types>',
    ],
    [
      '_rels/.rels',
      `${XML}<Relationships xmlns="${PACKAGE}/relationships">${relation(1, 'officeDocument', 'xl/workbook.xml')}</Relationships>`,
    ],
    [
      'xl/workbook.xml',
      `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets>` +
        sheets.map(({ name }, i) => `<sheet name="${escape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        '</sheets></workbook>',
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${XML}<Relationships xmlns="${PACKAGE}/relationships">` +
        sheets.map((_, i) => relation(i + 1, 'worksheet', `worksheets/sheet${i + 1}.xml`)).join('') +
        relation(sheets.length + 1, 'styles', 'styles.xml') +
        '</Relationships>',
    ],
    ['xl/styles.xml', stylesXml(currency)],
    ...sheets.map((sheet, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sheet)]),
  ]
}

const deflate = promisify(deflateRaw)

/** Numbers as the ZIP format has them: two or four bytes, lowest first. */
function bytes(...fields: [size: 2 | 4, value: number][]) {
  const buffer = Buffer.alloc(fields.reduce((length, [size]) => length + size, 0))
  let at = 0
  for (const [size, value] of fields) at = size === 2 ? buffer.writeUInt16LE(value, at) : buffer.writeUInt32LE(value, at)
  return buffer
}

/** A ZIP of these files, in this order. */
export async function zip(files: [name: string, content: string][]) {
  const body: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [name, content] of files) {
    const path = Buffer.from(name)
    const data = Buffer.from(content)
    const packed = await deflate(data)
    // Version needed, flags, method (deflate), time and date (1 January 1980), checksum and sizes.
    const about: [2 | 4, number][] = [
      [2, 20],
      [2, 0],
      [2, 8],
      [2, 0],
      [2, 0x21],
      [4, crc32(data)],
      [4, packed.length],
      [4, data.length],
      [2, path.length],
      [2, 0],
    ]
    const local = Buffer.concat([bytes([4, 0x04034b50], ...about), path, packed])
    body.push(local)
    directory.push(
      Buffer.concat([bytes([4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]), path]),
    )
    offset += local.length
  }
  const entries = Buffer.concat(directory)
  const end = bytes(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, files.length],
    [2, files.length],
    [4, entries.length],
    [4, offset],
    [2, 0],
  )
  return Buffer.concat([...body, entries, end])
}

export const writeWorkbook = (sheets: Sheet[], currency: { code: string; decimals: number }) =>
  zip(parts(sheets, currency))
