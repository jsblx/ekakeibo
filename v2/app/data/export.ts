import { useMutation } from '@tanstack/react-query'
import { apiFile } from './api.ts'
import { today } from './dates.ts'
import { exportFileName, XLSX_TYPE } from './export-file.ts'
import type { Currency } from './money.ts'
import { withQuery } from './server-source.ts'

/** Hands a file to the browser to save. It stays in memory until then and is stored nowhere else. */
function save(file: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = name
  link.click()
  // Not at once: some browsers read the file only after the click has returned.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

/** Downloads the books in one currency. */
export function useExport() {
  return useMutation({
    networkMode: 'always',
    mutationFn: async (currency: Currency) => {
      const day = today()
      save(await apiFile(withQuery('export', { currency, today: day }), XLSX_TYPE), exportFileName(currency, day))
    },
  })
}
