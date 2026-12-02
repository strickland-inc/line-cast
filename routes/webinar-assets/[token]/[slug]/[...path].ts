import { defineHandler } from 'void';
import { env } from 'void/env';
import { nowEpoch, serveWebinarAsset } from '../../../../src/server/webinars';

export const GET = defineHandler(async (c) => {
  const token = c.req.param('token')!;
  const slug = c.req.param('slug')!;
  const prefix = `/webinar-assets/${token}/${slug}/`;
  return serveWebinarAsset(c.env.IMAGES as R2Bucket, {
    token,
    slug,
    rawRest: c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : '',
    at: c.req.query('at'),
    secret: env.LINE_CHANNEL_SECRET,
    now: nowEpoch(),
  });
});
