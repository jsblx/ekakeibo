import { useMutation, useQueryClient } from '@tanstack/react-query'
import { today } from './dates.ts'
import { save } from './export.ts'
import { useSource } from './queries.ts'
import { wholeFileName } from './whole-file.ts'

/** Downloads all books of the person as one file. */
export function useWholeExport(onDone?: () => void) {
  const source = useSource()
  return useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      const day = today()
      save(await source.exportWhole(day), wholeFileName(day))
    },
    onSuccess: onDone,
  })
}

/** What a file holds and whether it can be loaded here. Nothing is written. */
export function useWholeCheck() {
  const source = useSource()
  return useMutation({ networkMode: 'always', mutationFn: (text: string) => source.checkWholeImport(text) })
}

/** Loads the file. Everything is read again after it, also after a failure. */
export function useWholeImport() {
  const source = useSource()
  const client = useQueryClient()
  return useMutation({
    networkMode: 'always',
    mutationFn: (text: string) => source.importWhole(text),
    onSettled: () => void client.invalidateQueries({ queryKey: ['data'] }),
  })
}

export const useRehearsesWholeImport = () => useSource().rehearsesWholeImport === true
