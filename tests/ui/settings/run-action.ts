// 設定の画面の action を呼び、action が shared に置いた結果（settingsResult）も受け取る。
// tests/ui/booking/page-app.ts の callPage は成功の 204 をそのまま返すので、shared を読むときはこちらを使う。
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { ValidationError } from 'void/handler';
import { testD1, testImages } from '../../helpers';

type Handler = (c: unknown) => unknown;

export interface ActionResult {
  status: number;
  /** 失敗の文（HTTPException の message）か、検査の失敗の本文 */
  error: string | null;
  /** action が setSettingsResult() で置いた値 */
  result: any;
}

export async function runAction(
  handler: Handler,
  options: { apiKey?: string; accountId?: string | null; json?: unknown },
): Promise<ActionResult> {
  const app = new Hono();
  app.use(async (c, next) => {
    c.set('shared' as never, { adminShell: { selectedAccountId: options.accountId ?? null } } as never);
    await next();
  });
  app.post('/admin/page', async (c) => {
    try {
      const out = await handler(c);
      const status = out instanceof Response ? out.status : 200;
      if (status >= 400) return c.json({ status, error: await (out as Response).text(), result: null });
      const shared = (c.get('shared' as never) as Record<string, unknown> | undefined) ?? {};
      return c.json({ status, error: null, result: shared.settingsResult ?? null });
    } catch (error) {
      if (error instanceof ValidationError) return c.json({ status: 422, error: JSON.stringify(error.errors), result: null });
      if (error instanceof HTTPException) {
        if (error.res) return c.json({ status: error.res.status, error: error.res.headers.get('location'), result: null });
        return c.json({ status: error.status, error: error.message, result: null });
      }
      throw error;
    }
  });
  const headers = new Headers({ 'content-type': 'application/json' });
  if (options.apiKey) headers.set('cookie', `lh_admin_session=${options.apiKey}`);
  const executionCtx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} };
  const res = await app.request(
    'https://linecast.test/admin/page',
    { method: 'POST', headers, body: JSON.stringify(options.json ?? {}) },
    { DB: testD1(), IMAGES: testImages() },
    executionCtx,
  );
  return (await res.json()) as ActionResult;
}
