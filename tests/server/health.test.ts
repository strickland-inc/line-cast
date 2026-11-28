import { describe, expect, it } from 'vite-plus/test';
import { call } from '../helpers';

describe('GET /health と GET /api/health', () => {
  it.each(['/health', '/api/health'])('%s は認証なしで { status: ok } を返す', async (path) => {
    const res = await call('GET', path);
    expect(res.status).toBe(200);
    expect(res.json()).toEqual({ success: true, data: { status: 'ok' } });
  });
});
