import { defineMiddleware } from 'void';
import { apiAuthGuard } from '../src/server/auth/guard';

export default defineMiddleware(apiAuthGuard);
