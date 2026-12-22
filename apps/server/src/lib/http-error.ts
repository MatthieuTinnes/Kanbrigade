import {
  errorMessage,
  isErrorCode,
  type ErrorCode,
  type ErrorInfo,
  type ErrorParams,
} from '@kanbrigade/shared'

/** The parameters of a code: optional when its text has none. */
export type ErrorArgs<C extends ErrorCode> = keyof ErrorParams<C> extends never
  ? [params?: ErrorParams<C>]
  : [params: ErrorParams<C>]

/**
 * Error with a code of `ERROR_MESSAGES`, for the client to translate; its message is the
 * English text, which the agents and the logs read.
 */
export class CodedError<C extends ErrorCode = ErrorCode> extends Error {
  readonly code: C
  readonly params: Record<string, string | number>

  constructor(code: C, ...[params]: ErrorArgs<C>) {
    const values = (params ?? {}) as Record<string, string | number>
    super(errorMessage(code, values))
    this.code = code
    this.params = values
  }
}

/** Business error turned into an HTTP response by the app's error handler. */
export class HttpError<C extends ErrorCode = ErrorCode> extends CodedError<C> {
  constructor(
    readonly statusCode: number,
    code: C,
    ...params: ErrorArgs<C>
  ) {
    super(code, ...params)
  }
}

export const notFound = <C extends ErrorCode>(code: C, ...params: ErrorArgs<C>) =>
  new HttpError(404, code, ...params)
export const conflict = <C extends ErrorCode>(code: C, ...params: ErrorArgs<C>) =>
  new HttpError(409, code, ...params)
export const badRequest = <C extends ErrorCode>(code: C, ...params: ErrorArgs<C>) =>
  new HttpError(400, code, ...params)

/** The HTTP error of an `ErrorInfo` (a check of the shared schemas that returns one). */
export function httpError(statusCode: number, info: ErrorInfo): HttpError {
  const code = isErrorCode(info.code) ? info.code : 'unexpected'
  const params = isErrorCode(info.code) ? (info.params ?? {}) : { detail: info.code }
  return new (HttpError as new (s: number, c: ErrorCode, p: object) => HttpError)(
    statusCode,
    code,
    params,
  )
}

/** Code and parameters of any error: an uncoded one gives `unexpected` with its message. */
export function errorInfo(error: unknown): ErrorInfo {
  if (error instanceof CodedError) {
    return Object.keys(error.params).length
      ? { code: error.code, params: error.params }
      : { code: error.code }
  }
  return { code: 'unexpected', params: { detail: (error as Error)?.message ?? String(error) } }
}

/** Body of an API error answer. */
export function errorBody(code: ErrorCode, params: Record<string, string | number> = {}) {
  return {
    error: errorMessage(code, params),
    code,
    ...(Object.keys(params).length && { params }),
  }
}

/**
 * Code and parameters of a zod issue whose message is a code (the shared schemas' own checks);
 * other issues are `undefined`.
 */
export function issueCode(issue: {
  message: string
  params?: Record<string, unknown>
}): { code: ErrorCode; params: Record<string, string | number> } | undefined {
  if (!isErrorCode(issue.message)) return undefined
  const params = Object.fromEntries(
    Object.entries(issue.params ?? {}).filter(
      (entry): entry is [string, string | number] =>
        typeof entry[1] === 'string' || typeof entry[1] === 'number',
    ),
  )
  return { code: issue.message, params }
}
