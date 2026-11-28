// POST /api/webinars/:id/video（owner・admin）。アップロード済みのリビジョンがそろっていれば公開に切り替える。
// 応答は data で包まない `{ success: true, videoPrefix, warning? }`
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { promoteWebinarVideo } from '../../../../src/server/webinars';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const result = await promoteWebinarVideo(c.env.IMAGES as R2Bucket, c.req.param('id')!, body ?? {});
  return c.json({ success: true as const, ...result });
});
