import { defineMiddleware } from 'void';
import { rateLimit } from '../src/server/rate-limit';

export default defineMiddleware(rateLimit);
