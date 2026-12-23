import { SECRET_MASK, type McpKeyValue } from '@kanbrigade/shared'

/** Headers or variables sent to the browser: their values are masked. */
export const maskEntries = (entries: McpKeyValue[]): McpKeyValue[] =>
  entries.map((entry) => (entry.value ? { ...entry, value: SECRET_MASK } : entry))

/** Values sent back masked keep their stored value (same name). */
export const unmaskEntries = (entries: McpKeyValue[], stored: McpKeyValue[] = []): McpKeyValue[] =>
  entries.map((entry) =>
    entry.value === SECRET_MASK
      ? { ...entry, value: stored.find((old) => old.name === entry.name)?.value ?? '' }
      : entry,
  )
