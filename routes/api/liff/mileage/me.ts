// GET /api/liff/mileage/me?lineAccessToken=（LIFF。アフィリエイター登録は要らない）
// 応答は `{ success:true, mileage, history, insights, opportunities }`（data で包まない）
import { defineHandler } from 'void';
import { getMileageWallet, resolveFriendFromLineToken } from '../../../../src/server/affiliates';

export const GET = defineHandler(async (c) => {
  const friend = await resolveFriendFromLineToken(c.req.query('lineAccessToken'));
  const requested = Number.parseInt(c.req.query('limit') ?? '', 10);
  const limit = Number.isFinite(requested) ? Math.min(100, Math.max(1, requested)) : 20;
  return c.json({ success: true, ...(await getMileageWallet(friend, limit)) });
});
