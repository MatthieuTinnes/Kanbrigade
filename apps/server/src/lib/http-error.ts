/** Business error turned into an HTTP response by the app's error handler. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message)
  }
}

export const notFound = (what: string) => new HttpError(404, `${what} introuvable`)
export const conflict = (message: string) => new HttpError(409, message)
