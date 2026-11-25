import { isErrorCode, type ErrorInfo } from '@kanbrigade/shared'
import { t } from '@/i18n'

/**
 * An error the server reports as a code, in the interface's language. An unknown code (a newer
 * server) shows `fallback`, else its `detail` parameter, else the code itself.
 */
export function errorText(error: ErrorInfo, fallback?: string): string {
  if (isErrorCode(error.code)) return t(`errors.${error.code}`, error.params ?? {})
  return fallback ?? String(error.params?.detail ?? error.code)
}

/** Message of a zod issue: the shared schemas' own checks give a code and its parameters. */
export function issueText(issue: { message: string; params?: unknown }): string {
  if (!isErrorCode(issue.message)) return issue.message
  return errorText({
    code: issue.message,
    params: issue.params as ErrorInfo['params'],
  })
}
