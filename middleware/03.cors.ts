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
