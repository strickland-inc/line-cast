import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { describe, expect, it } from 'vite-plus/test';
import { defineHandler } from 'void';
import { convertReturnValue } from 'void/response';
import { z } from 'zod';
import apiErrors from '../../middleware/02.api-errors';
import { ApiError, fail, ok, pageEnvelope, readLimitOffset, readPage } from '../../src/server/http';
import { call } from '../helpers';

function appWith(register: (app: Hono) => void) {
  const app = new Hono();
  app.use(apiErrors);
  register(app);
  return app;
}

const voidRoute = (handler: (c: any) => unknown) => async (c: any) => convertReturnValue(await handler(c));

describe('ok と fail', () => {
  it('成功は { success: true, data }、extra は data の外', async () => {
    const app = new Hono();
    app.get('/a', (c) => ok(c, { id: 1 }));
    app.post('/b', (c) => ok(c, { id: 2 }, 201, { csrfToken: 't' }));
    app.get('/c', (c) => fail(c, 409, 'Conflict here'));
    expect(await (await app.request('/a')).json()).toEqual({ success: true, data: { id: 1 } });
    const b = await app.request('/b', { method: 'POST' });
    expect(b.status).toBe(201);
    expect(await b.json()).toEqual({ success: true, data: { id: 2 }, csrfToken: 't' });
    const c = await app.request('/c');
    expect(c.status).toBe(409);
    expect(await c.json()).toEqual({ success: false, error: 'Conflict here' });
  });
});

describe('/api の失敗の形', () => {
  it('投げた例外は 500 { success: false, error: Internal server error }', async () => {
    const app = appWith((a) =>
      a.get('/api/boom', () => {
        throw new Error('secret detail');
      }),
    );
    const res = await app.request('/api/boom');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: 'Internal server error' });
  });

  it('ApiError はその状態コードと文', async () => {
    const app = appWith((a) =>
      a.get('/api/missing', () => {
        throw new ApiError(404, 'Friend not found');
      }),
    );
    const res = await app.request('/api/missing');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'Friend not found' });
  });

  it('応答つきの HTTPException（リダイレクト）はそのまま', async () => {
    const app = appWith((a) =>
      a.get('/api/redirect', (c) => {
        throw new HTTPException(302, { res: c.redirect('/elsewhere') });
      }),
    );
    const res = await app.request('/api/redirect');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/elsewhere');
  });

  it('/api でないパスの例外は変えない', async () => {
    const app = appWith((a) =>
      a.get('/t/x', () => {
        throw new Error('x');
      }),
    );
    const res = await app.request('/t/x');
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('Internal Server Error');
  });

  it('どのルートにも当たらない /api は 404 Not found。メソッドが合わないときも同じ', async () => {
    const unknown = await call('GET', '/api/health/nope', { bearer: 'test-env-api-key' });
    expect(unknown.status).toBe(404);
    expect(unknown.json()).toEqual({ success: false, error: 'Not found' });
    const wrongMethod = await call('POST', '/api/health');
    expect(wrongMethod.status).toBe(404);
    expect(wrongMethod.json()).toEqual({ success: false, error: 'Not found' });
  });

  it('アプリの応答には Cache-Control の既定が付く', async () => {
    expect((await call('GET', '/api/health')).headers.get('cache-control')).toBe('private, no-store');
    expect((await call('GET', '/health')).headers.get('cache-control')).toBe('no-store');
  });
});

describe('入力の検査の失敗', () => {
  const body = z.object({
    name: z.string({ error: 'name is required' }).min(1, { error: 'name is required' }),
    role: z.enum(['owner', 'admin', 'staff'], { error: 'role must be owner, admin, or staff' }),
  });
  const app = appWith((a) => {
    a.post('/api/staff', voidRoute(defineHandler.withValidator({ body })((c, { body }) => ok(c, body, 201))));
    a.get('/api/list', voidRoute(defineHandler.withValidator({ query: z.object({ limit: z.coerce.number().int().max(100, { error: 'limit too large' }) }) })((c, { query }) => ok(c, query))));
  });

  it('通れば handler に渡る', async () => {
    const res = await app.request('/api/staff', { method: 'POST', body: JSON.stringify({ name: 'A', role: 'admin' }), headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true, data: { name: 'A', role: 'admin' } });
  });

  it('body の誤りは 400 { success: false, error: <最初の issue の文> }', async () => {
    const res = await app.request('/api/staff', { method: 'POST', body: JSON.stringify({ role: 'admin' }), headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'name is required' });

    const role = await app.request('/api/staff', { method: 'POST', body: JSON.stringify({ name: 'A', role: 'x' }), headers: { 'content-type': 'application/json' } });
    expect(await role.json()).toEqual({ success: false, error: 'role must be owner, admin, or staff' });
  });

  it('JSON でない本文は 400 Invalid JSON body', async () => {
    const res = await app.request('/api/staff', { method: 'POST', body: '{', headers: { 'content-type': 'application/json' } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'Invalid JSON body' });
  });

  it('query の誤りも同じ形', async () => {
    const res = await app.request('/api/list?limit=500');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'limit too large' });
  });

  it('ルートが自分で返した 400 は変えない', async () => {
    const own = appWith((a) => a.post('/api/x', (c) => c.json({ success: false, error: 'content is required', issues: [] }, 400)));
    expect(await (await own.request('/api/x', { method: 'POST' })).json()).toEqual({ success: false, error: 'content is required', issues: [] });
  });
});

describe('ページング', () => {
  const app = new Hono();
  app.get('/lo', (c) => c.json(readLimitOffset(c, { defaultLimit: 50, maxLimit: 500 })));
  app.get('/p', (c) => c.json(readPage(c, { defaultLimit: 20 })));

  it('limit と offset は数でなければ既定、範囲の外は端に寄せる', async () => {
    expect(await (await app.request('/lo')).json()).toEqual({ limit: 50, offset: 0 });
    expect(await (await app.request('/lo?limit=abc&offset=-3')).json()).toEqual({ limit: 50, offset: 0 });
    expect(await (await app.request('/lo?limit=9999&offset=10')).json()).toEqual({ limit: 500, offset: 10 });
    expect(await (await app.request('/lo?limit=0')).json()).toEqual({ limit: 1, offset: 0 });
  });

  it('page は 1 から', async () => {
    expect(await (await app.request('/p?page=3&limit=10')).json()).toEqual({ page: 3, limit: 10, offset: 20 });
    expect(await (await app.request('/p?page=0')).json()).toEqual({ page: 1, limit: 20, offset: 0 });
  });

  it('pageEnvelope は GET /api/friends と同じ形', () => {
    expect(pageEnvelope(['a', 'b'], 5, { limit: 2, offset: 2 })).toEqual({ items: ['a', 'b'], total: 5, page: 2, limit: 2, hasNextPage: true });
    expect(pageEnvelope([], 4, { limit: 2, offset: 2 }).hasNextPage).toBe(false);
  });
});
