import { defineHandler } from 'void';
import { fetchExternalImage } from '../../../../../src/server/richmenus';

export const GET = defineHandler((c) => fetchExternalImage(c.req.query('accountId'), c.req.param('richMenuId')));
