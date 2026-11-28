// GET /api/webinars/:id/user-comments（視聴者のコメント。新しい順）
import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { listUserComments, requireWebinar } from '../../../../src/server/webinars';

export const GET = defineHandler(async (c) => {
  const webinar = await requireWebinar(c.req.param('id')!);
  const items = await listUserComments(webinar.id);
  return ok(
    c,
    items.map((cm) => ({
      id: cm.id,
      friendId: cm.friend_id,
      friendName: cm.friend_name ?? null,
      pictureUrl: cm.picture_url ?? null,
      sessionStartAt: cm.session_start_at,
      atSeconds: cm.at_seconds,
      body: cm.body,
      createdAt: cm.created_at,
    })),
  );
});
