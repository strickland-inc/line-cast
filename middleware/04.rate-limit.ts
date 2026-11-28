// 4. レート制限。認証より前に走らせ、集中を早く止める（規則は src/server/rate-limit.ts）。
import { defineMiddleware } from 'void';
import { rateLimit } from '../src/server/rate-limit';

export default defineMiddleware(rateLimit);
