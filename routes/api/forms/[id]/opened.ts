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
