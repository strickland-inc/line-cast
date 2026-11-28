// 3. CORS。cookie で認証するので origin のワイルドカードは使えない。同一 origin と env ADMIN_ORIGIN の
// 許可リストだけを反射し、それ以外には Access-Control-Allow-Origin を付けない。
import { cors } from 'hono/cors';
import { defineMiddleware } from 'void';
import { env } from 'void/env';
import { resolveCorsOrigin } from '../src/server/auth/admin-config';

export default defineMiddleware(
  cors({
    origin: (origin, c) => resolveCorsOrigin({ ADMIN_ORIGIN: env.ADMIN_ORIGIN }, origin, c.req.url),
    credentials: true,
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'x-admin-api-key', 'Idempotency-Key'],
    maxAge: 600,
  }),
);
