/**
 * Application error with a stable machine-readable code and an HTTP status.
 * `details` is a safe, user-facing list (never stack traces, paths or secrets).
 */
export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: string[];
  readonly expose: boolean;

  constructor(
    code: string,
    message: string,
    opts: { status?: number; details?: string[]; expose?: boolean } = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = opts.status ?? 400;
    this.details = opts.details;
    this.expose = opts.expose ?? true;
  }
}

export const badRequest = (code: string, message: string, details?: string[]) =>
  new AppError(code, message, { status: 400, details });

export const unauthorized = (code = 'unauthorized', message = 'Authentication required') =>
  new AppError(code, message, { status: 401 });

export const forbidden = (code = 'forbidden', message = 'Not allowed') =>
  new AppError(code, message, { status: 403 });

export const notFound = (code = 'not_found', message = 'Not found') =>
  new AppError(code, message, { status: 404 });

export const conflict = (code: string, message: string) =>
  new AppError(code, message, { status: 409 });

export const tooManyRequests = (code = 'rate_limited', message = 'Rate limited') =>
  new AppError(code, message, { status: 429 });

export const serverError = (code = 'internal_error', message = 'Internal error') =>
  new AppError(code, message, { status: 500, expose: false });
