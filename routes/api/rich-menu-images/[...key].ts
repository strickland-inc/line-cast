import { defineHandler } from 'void';
import { createStorage } from 'void/storage';
import { readEditorImage } from '../../../src/server/richmenus';

export const GET = defineHandler(async (c) => {
  const image = await readEditorImage(createStorage(c.env.IMAGES as R2Bucket), c.req.param('key') ?? '');
  return image ?? c.text('404 Not Found', 404);
});
