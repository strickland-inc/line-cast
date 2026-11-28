// /api の下で、どのルートにも当たらない要求。404 `{ success: false, error: 'Not found' }`。
// メソッドが合わない要求（GET だけのルートへの POST など）もここに来る（同じ 404）。
import { defineHandler } from 'void';
import { fail } from '../../src/server/http';

export default defineHandler((c) => fail(c, 404, 'Not found'));
