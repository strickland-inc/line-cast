// /admin（ホーム）。選択中の LINE アカウントの未対応・友だちの増減・予約中の一斉配信。
// LINE から読む値（ブロック数と前日比、配信の残り）は ?line=1 のときだけ読む（LINE の API を開くたびに呼ばない）。
import { defineHead, defer, type InferProps } from 'void';
import { defineHandler } from 'void/handler';
import { readSelectedAccount } from '../../src/server/admin-shell';
import { requirePageStaff } from '../../src/server/auth/page';
import { loadAccountDeliveryHealth, loadHomeSummary } from '../../src/server/crm/admin-views';

export const head = defineHead(() => ({ title: 'ホーム' }));

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  await requirePageStaff(c);
  const account = await readSelectedAccount(c);
  if (!account) return { account: null, summary: null, lineRequested: false, line: null };
  const lineRequested = c.req.query('line') === '1';
  return {
    account: { id: account.id, name: account.name },
    summary: await loadHomeSummary(account.id),
    lineRequested,
    line: lineRequested
      ? defer(async () => {
          try {
            return { ok: true as const, health: await loadAccountDeliveryHealth(account.id) };
          } catch (error) {
            console.error('[admin-home] delivery health failed', error);
            return { ok: false as const, health: null };
          }
        })
      : null,
  };
});
