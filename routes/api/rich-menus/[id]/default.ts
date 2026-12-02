import { defineHandler } from 'void';
import { ok } from '../../../../src/server/http';
import { asRichMenuFailure, setLineDefaultRichMenu } from '../../../../src/server/richmenus';

export const POST = defineHandler(async (c) => {
  await asRichMenuFailure('Failed to set default rich menu', () =>
    setLineDefaultRichMenu(c.req.query('accountId'), c.req.param('id')!),
  );
  return ok(c, null);
});
