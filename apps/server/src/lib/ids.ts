import { customAlphabet } from 'nanoid'

/** Short, readable id for runs and questions. */
export const shortId = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 10)

/** Secret token (MCP server). */
export const secretToken = customAlphabet(
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  40,
)
