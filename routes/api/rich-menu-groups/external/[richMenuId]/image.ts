// GET /api/rich-menu-groups/external/:richMenuId/image?accountId=。LINE 上のメニュー画像の中継。
// staff 認証（管理画面の cookie の GET は CSRF が要らないので <img> で読める）。
// richMenuId は英数字と `-` だけを通し、パスを組み替えさせない。
import { defineHandler } from 'void';
import { fetchExternalImage } from '../../../../../src/server/richmenus';

export const GET = defineHandler((c) => fetchExternalImage(c.req.query('accountId'), c.req.param('richMenuId')));
