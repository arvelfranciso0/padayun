/**
 * An error the client is meant to see. `code` is stable and machine-readable
 * (the app maps codes like `quota_exceeded` to screens); `message` is the human
 * sentence. Anything thrown that isn't an HttpError becomes a generic 500.
 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  /** Figures the app shows with the message, such as how far a plan is from fitting. Numbers only, never client text. */
  readonly details: ErrorDetails | undefined;

  constructor(status: number, code: string, message: string, details?: ErrorDetails) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type ErrorDetails = Record<string, number | null>;

/** The one error shape every endpoint returns. */
export type ErrorBody = { error: { code: string; message: string; requestId?: string; details?: ErrorDetails } };
