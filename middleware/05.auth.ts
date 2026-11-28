// 5. /api の認証（判定は src/server/auth/guard.ts）。通ると c.get('staff') が入る。
// /api 以外（管理画面のページを含む）は素通しする。ページは requirePageStaff(c) で守る。
import { defineMiddleware } from 'void';
import { apiAuthGuard } from '../src/server/auth/guard';

export default defineMiddleware(apiAuthGuard);
