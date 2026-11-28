import { lineAccounts } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { refreshLineAccessTokens, shouldRefreshToken } from '../../src/server/accounts';
import type { JobContext } from '../../src/server/jobs/context';
import { LineClient } from '../../src/server/line';
import { toJstString } from '../../src/server/time';
import { createLineAccount, lineApi, testDb } from '../helpers';

const DAY = 86_400_000;

function jobContext(now = new Date()): JobContext {
  const silent = { info: () => {}, warn: () => {}, error: () => {} };
  return {
    env: {} as JobContext['env'],
    now,
    lineClients: new Map(),
    defaultLineClient: new LineClient('test-env-channel-token'),
    workerUrl: undefined,
    logger: silent,
    sleep: async () => {},
  };
}

async function readAccount(id: string) {
  const [row] = await testDb().select().from(lineAccounts).where(eq(lineAccounts.id, id));
  return row!;
}

describe('shouldRefreshToken', () => {
  const now = Date.parse('2026-11-26T00:00:00Z');
  it.each([
    [null, true],
    ['not-a-date', true],
    [toJstString(new Date(now + 6 * DAY)), true],
    [toJstString(new Date(now + 8 * DAY)), false],
  ])('token_expires_at=%s → %s', (tokenExpiresAt, expected) => {
    expect(shouldRefreshToken({ tokenExpiresAt }, now)).toBe(expected);
  });
});

describe('refreshLineAccessTokens', () => {
  it('期限が NULL か 7 日未満の有効なアカウントだけを取り直し、トークンと期限（JST）を書く', async () => {
    const unknown = await createLineAccount({ tokenExpiresAt: null });
    const soon = await createLineAccount({ tokenExpiresAt: toJstString(new Date(Date.now() + 2 * DAY)) });
    const fresh = await createLineAccount({ tokenExpiresAt: toJstString(new Date(Date.now() + 20 * DAY)) });
    const inactive = await createLineAccount({ isActive: 0, tokenExpiresAt: null });
    let n = 0;
    lineApi.on('POST', '/v2/oauth/accessToken', () => ({
      json: { access_token: `issued-${++n}`, expires_in: 30 * 86400, token_type: 'Bearer' },
    }));

    await refreshLineAccessTokens(jobContext());

    const requests = lineApi.calls('POST', '/v2/oauth/accessToken');
    expect(requests).toHaveLength(2);
    expect(requests.map((r) => r.form().get('client_id')).sort()).toEqual([unknown.channelId, soon.channelId].sort());
    expect(requests[0]!.form().get('grant_type')).toBe('client_credentials');

    for (const account of [unknown, soon]) {
      const row = await readAccount(account.id);
      expect(row.channelAccessToken).toMatch(/^issued-/);
      expect(row.tokenExpiresAt).toMatch(/\+09:00$/);
      expect(Date.parse(row.tokenExpiresAt!) - Date.now()).toBeGreaterThan(29 * DAY);
    }
    expect((await readAccount(fresh.id)).channelAccessToken).toBe(fresh.channelAccessToken);
    expect((await readAccount(inactive.id)).channelAccessToken).toBe(inactive.channelAccessToken);
  });

  it('発行に失敗したら期限を元に戻し、次の tick で取り直せる', async () => {
    const account = await createLineAccount({ tokenExpiresAt: null });
    lineApi.once('POST', '/v2/oauth/accessToken', { status: 400, json: { error: 'invalid_client' } });
    await refreshLineAccessTokens(jobContext());
    const row = await readAccount(account.id);
    expect(row.channelAccessToken).toBe(account.channelAccessToken);
    expect(row.tokenExpiresAt).toBeNull();

    lineApi.once('POST', '/v2/oauth/accessToken', { json: { access_token: 'second', expires_in: 2592000, token_type: 'Bearer' } });
    await refreshLineAccessTokens(jobContext());
    expect((await readAccount(account.id)).channelAccessToken).toBe('second');
  });

  it('2 本が同時に走っても、1 つのアカウントのトークンは 1 回だけ発行する', async () => {
    await createLineAccount({ tokenExpiresAt: null });
    lineApi.on('POST', '/v2/oauth/accessToken', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return { json: { access_token: 'once', expires_in: 2592000, token_type: 'Bearer' } };
    });
    await Promise.all([refreshLineAccessTokens(jobContext()), refreshLineAccessTokens(jobContext())]);
    expect(lineApi.calls('POST', '/v2/oauth/accessToken')).toHaveLength(1);
  });
});
