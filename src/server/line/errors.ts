// LINE の API が 2xx 以外を返したときの例外。

/** LINE が月間の送信上限を超えたときに 429 の本文へ入れる文言（一字一句）。レート制限の 429 とはこれで分ける */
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

/**
 * LINE プランの月間上限の 429（`line-plan-quota-insufficient`）。自動で再試行しない。
 * 送信の経路は、これを受けたら残りを止めて記録と通知に回す。
 */
export class LineMonthlyLimitError extends LineApiError {
  readonly reason = 'line-plan-quota-insufficient' as const;
  constructor(statusText: string, responseBody: string, path: string) {
    super(429, statusText, responseBody, path);
    this.name = 'LineMonthlyLimitError';
  }
}

/** 429 で、本文に上限の文言がある */
export function isLineMonthlyLimit429(err: unknown): err is LineApiError {
  return err instanceof LineApiError && err.status === 429 && err.responseBody.includes(LINE_MONTHLY_LIMIT_MESSAGE);
}

/** 送信元のアカウントが決まらない（無効、トークンが空、未指定） */
export class LineSenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LineSenderError';
  }
}
