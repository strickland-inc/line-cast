// POST /api/users/:id/link（owner・admin）。友だちをユーザーに結ぶ
import { defineHandler } from 'void';
import { requireRole } from '../../../../src/server/auth';
import { ok } from '../../../../src/server/http';
import { linkBody, linkFriendToUser } from '../../../../src/server/users';

export const POST = defineHandler(
  requireRole('owner', 'admin'),
  defineHandler.withValidator({ body: linkBody })(async (c, { body }) => {
    await linkFriendToUser(c.req.param('id')!, body.friendId);
    return ok(c, null);
  }),
);
