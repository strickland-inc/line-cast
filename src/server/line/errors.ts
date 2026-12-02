export const LINE_MONTHLY_LIMIT_MESSAGE = 'You have reached your monthly limit.';

export class LineApiError extends Error {
  constructor(
    readonly status: number,
    readonly statusText: string,
    readonly responseBody: string,
    readonly path: string,
  ) {
    super(`LINE API error: ${status} ${statusText} — ${responseBody}`);
    this.name = 'LineApiError';
  }
}

export class LineMonthlyLimitError extends LineApiError {
  readonly reason = 'line-plan-quota-insufficient' as const;
  constructor(statusText: string, responseBody: string, path: string) {
    super(429, statusText, responseBody, path);
    this.name = 'LineMonthlyLimitError';
  }
}

export function isLineMonthlyLimit429(err: unknown): err is LineApiError {
  return err instanceof LineApiError && err.status === 429 && err.responseBody.includes(LINE_MONTHLY_LIMIT_MESSAGE);
}

export class LineSenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LineSenderError';
  }
}
