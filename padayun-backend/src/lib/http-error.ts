/**
 * An error the client is meant to see. `code` is stable and machine-readable
 * (the app maps codes like `quota_exceeded` to screens); `message` is the human
 * sentence. Anything thrown that isn't an HttpError becomes a generic 500.
 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

/** The one error shape every endpoint returns. */
export type ErrorBody = { error: { code: string; message: string; requestId?: string } };
