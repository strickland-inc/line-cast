// PUT /api/webinars/:id/assets/:revision/*（owner・admin）。HLS のファイルを1つ R2 に置く。
// マルチパートではなく、本文そのものを1回の put で書く。応答は `{ success: true, key }`
import { defineHandler } from 'void';
import { requireRole } from '../../../../../../src/server/auth';
import { uploadWebinarAsset } from '../../../../../../src/server/webinars';

export const PUT = defineHandler(requireRole('owner', 'admin'), async (c) => {
  const revision = c.req.param('revision')!;
  const marker = `/assets/${revision}/`;
  const at = c.req.path.indexOf(marker);
  const result = await uploadWebinarAsset(c.env.IMAGES as R2Bucket, {
    webinarId: c.req.param('id')!,
    revision,
    rawRest: at >= 0 ? c.req.path.slice(at + marker.length) : '',
    contentLength: c.req.header('Content-Length'),
    readBody: () => c.req.arrayBuffer(),
  });
  return c.json({ success: true as const, ...result });
});
