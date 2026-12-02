import { defineHandler } from 'void';
import { LINK_BASE_URL_KEY, getUrlSetting, setUrlSetting, urlSettingBody } from '../../../src/server/accounts';
import { requireRole } from '../../../src/server/auth';
import { ok } from '../../../src/server/http';

export const GET = defineHandler(async (c) => ok(c, await getUrlSetting(LINK_BASE_URL_KEY)));

export const PUT = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: urlSettingBody })(async (c, { body }) => {
    await setUrlSetting(LINK_BASE_URL_KEY, typeof body.value === 'string' ? body.value : '');
    return c.json({ success: true as const });
  }),
);
