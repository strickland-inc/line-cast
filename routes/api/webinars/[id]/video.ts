import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { promoteWebinarVideo } from '../../../../src/server/webinars';

export const POST = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const result = await promoteWebinarVideo(c.env.IMAGES as R2Bucket, c.req.param('id')!, body ?? {});
  return c.json({ success: true as const, ...result });
});
