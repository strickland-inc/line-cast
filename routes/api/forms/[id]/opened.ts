// POST /api/forms/:id/opened（公開。LIFF がフォームを開いたときの記録）
// ID トークンがあれば本人として、無ければ匿名で記録する。応答は失敗しても常に 200 `{ success: true }`
import { defineHandler } from 'void';
import { recordOpenForCaller } from '../../../../src/server/forms';

export const POST = defineHandler(async (c) => {
  try {
    await recordOpenForCaller(c.req.param('id')!, c.req.header('Authorization'));
  } catch (error) {
    console.error('POST /api/forms/:id/opened error:', error);
  }
  return c.json({ success: true as const });
});
