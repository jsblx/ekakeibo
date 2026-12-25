import { crc32, inflateRawSync } from 'node:zlib'

/**
 * Reads back the .xlsx files of the export, for the tests. It reads only what the export writes, and
 * fails on a ZIP whose directory, sizes or checksums do not fit.
 */

/** The content of each file in the ZIP. */
export function unzip(file: Buffer): Map<string, string> {
  const end = file.length - 22
  if (file.readUInt32LE(end) !== 0x06054b50) throw new Error('No end of ZIP')
  const files = new Map<string, string>()
  let at = file.readUInt32LE(end + 16)
  for (let n = 0; n < file.readUInt16LE(end + 10); n++) {
    if (file.readUInt32LE(at) !== 0x02014b50) throw new Error('No entry in the directory')
    const [checksum, packed, size] = [16, 20, 24].map((field) => file.readUInt32LE(at + field))
    const nameLength = file.readUInt16LE(at + 28)
    const name = file.toString('utf8', at + 46, at + 46 + nameLength)
    const local = file.readUInt32LE(at + 42)
    if (file.readUInt32LE(local) !== 0x04034b50) throw new Error(`No file at the place of ${name}`)
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28)
    const data = inflateRawSync(file.subarray(start, start + packed!))
    if (data.length !== size || crc32(data) !== checksum) throw new Error(`${name} is damaged`)
    files.set(name, data.toString('utf8'))
    at += 46 + nameLength
  }
  return files
}

const unescape = (text: string) =>
  text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')

const attribute = (xml: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(xml)?.[1]

const dayOf = (serial: string) => new Date(Date.UTC(1899, 11, 30 + Number(serial))).toISOString().slice(0, 10)

/**
 * The rows of each tab, by its name, with the header first. Text and numbers are as they are written,
 * dates are "YYYY-MM-DD" again, and empty cells are "".
 */
export function readWorkbook(file: Buffer): Record<string, string[][]> {
  const files = unzip(file)
  const names = [...files.get('xl/workbook.xml')!.matchAll(/<sheet [^>]*>/g)].map(([tag]) => unescape(attribute(tag, 'name')!))
  return Object.fromEntries(
    names.map((name, i) => {
      const xml = files.get(`xl/worksheets/sheet${i + 1}.xml`)!
      const rows = [...xml.matchAll(/<row [^>]*?(?:\/>|>(.*?)<\/row>)/gs)].map(([, content = '']) => {
        const cells: string[] = []
        for (const [, tag = '', inside = ''] of content.matchAll(/<c ([^>]*)>(.*?)<\/c>/gs)) {
          const column = attribute(` ${tag}`, 'r')!.charCodeAt(0) - 65
          const text = /<t [^>]*>(.*?)<\/t>/s.exec(inside)?.[1]
          const value = /<v>(.*?)<\/v>/.exec(inside)?.[1] ?? ''
          while (cells.length < column) cells.push('')
          cells[column] = text !== undefined ? unescape(text) : attribute(` ${tag}`, 's') === '1' ? dayOf(value) : value
        }
        return cells
      })
      const width = rows[0]!.length
      return [name, rows.map((row) => Array.from({ length: width }, (_, column) => row[column] ?? ''))]
    }),
  )
}
