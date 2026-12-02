import { defineHandler } from 'void';
import { createStorage } from 'void/storage';
import { fail } from '../../src/server/http';
import { IMAGE_NOT_FOUND, imageResponse } from '../../src/server/platform/images';

export const GET = defineHandler(async (c) => {
  const res = await imageResponse(createStorage(c.env.IMAGES as R2Bucket), c.req.param('key')!);
  return res ?? fail(c, 404, IMAGE_NOT_FOUND);
});
