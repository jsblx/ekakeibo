export interface CsvRecord {
  /** Where it starts in the file, counted from 1. */
  line: number
  cells: string[]
}

/** Without this, everything after a stray quote would be one long cell, and rows would be missing. */
export class UnclosedQuote extends Error {
  readonly line: number
  constructor(line: number) {
    super(`The quote on line ${line} is never closed.`)
    this.line = line
  }
}

/** Splits CSV text as RFC 4180 describes it. Leaves out empty lines, and the spaces around a cell. */
export function parseCsv(input: string, delimiter: string, most = Infinity): CsvRecord[] {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const records: CsvRecord[] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let [line, start, opened] = [1, 1, 1]
  const endCell = () => {
    cells.push(cell.trim())
    cell = ''
  }
  const endRecord = () => {
    endCell()
    if (cells.some(Boolean)) records.push({ line: start, cells })
    cells = []
  }
  for (let i = 0; i < text.length && records.length < most; i++) {
    const char = text[i]!
    if (quoted) {
      if (char === '\n') line++
      if (char !== '"') cell += char
      else if (text[i + 1] === '"') {
        cell += '"'
        i++
      } else quoted = false
    } else if (char === '"' && !cell.trim()) {
      quoted = true
      opened = line
      cell = ''
    } else if (char === delimiter) {
      endCell()
    } else if (char === '\n') {
      endRecord()
      start = ++line
    } else {
      cell += char
    }
  }
  if (quoted) throw new UnclosedQuote(opened)
  if (records.length < most) endRecord()
  return records
}

/** Most banks write UTF-8. Older exports are in the character set of Windows. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}
