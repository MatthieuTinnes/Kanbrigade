import { customAlphabet } from 'nanoid'

/** Identifiant court et lisible pour les exécutions et les questions. */
export const shortId = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 10)

/** Jeton secret (serveur MCP). */
export const secretToken = customAlphabet(
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  40,
)
