// GET・PUT /api/account-settings/tracked-link-base-url。計測リンク /t/<code> のベース URL。未設定なら利用側は WORKER_URL（line_account_id は __global__）
// PUT はリンクのドメイン設定なので owner・admin だけ。空文字で消す
import { defineHandler } from 'void';
import { TRACKED_LINK_BASE_URL_KEY, getUrlSetting, setUrlSetting, urlSettingBody } from '../../../src/server/accounts';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await getUrlSetting(TRACKED_LINK_BASE_URL_KEY)));

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: urlSettingBody })(async (c, { body }) => {
    await setUrlSetting(TRACKED_LINK_BASE_URL_KEY, typeof body.value === 'string' ? body.value : '');
    return c.json({ success: true as const });
  }),
);
