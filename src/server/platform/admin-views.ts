import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { failAction } from '../booking/admin-views';

export const SETTINGS_RESULT_KEY = 'settingsResult';

export function setSettingsResult(c: Context, value: unknown): void {
  const shared = (c.get('shared' as never) as Record<string, unknown> | undefined) ?? {};
  c.set('shared' as never, { ...shared, [SETTINGS_RESULT_KEY]: value } as never);
}

export async function runSettingsAction<T>(fn: () => Promise<T>, messages: Record<string, string>, fallback: string): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof HTTPException && !error.res) {
      const mapped = messages[error.message] ?? (/[ぁ-んァ-ヶ一-龠]/.test(error.message) ? error.message : fallback);
      failAction(error.status, mapped);
    }
    throw error;
  }
}
