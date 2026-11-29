import { accountSettings, engagementEvents, friendScenarios, friendTags, linkClicks, trackedLinks } from '@schema';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { signTrackedLinkFriend } from '../../src/server/messages';
import { createScenario, createTag } from '../core/fixtures';
import { call, cookieSession, createFriend, createLineAccount, createStaff, flushWaitUntil, lineApi, setEnv, testDb } from '../helpers';
import { mockLiffTokens } from '../booking/helpers';
import type { StaffRow } from '../helpers/factories';

let member: StaffRow;

beforeEach(async () => {
  member = await createStaff({ role: 'staff' });
});

async function createLink(values: Partial<typeof trackedLinks.$inferInsert> = {}) {
  const [row] = await testDb()
    .insert(trackedLinks)
    .values({ id: crypto.randomUUID(), name: 'LP', originalUrl: 'https://example.com/lp', shortCode: 'Abc1234', ...values })
    .returning();
  return row!;
}

async function clicksOf(linkId: string) {
  return testDb().select().from(linkClicks).where(eq(linkClicks.trackedLinkId, linkId));
}

describe('POST /api/tracked-links', () => {
  it('作って 201 で返す。trackingUrl はリクエストの origin と短いコード', async () => {
    const res = await call('POST', '/api/tracked-links', { bearer: member.apiKey, json: { name: 'Campaign', originalUrl: 'https://example.com/x' } });
    expect(res.status).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ name: 'Campaign', originalUrl: 'https://example.com/x', isActive: true, clickCount: 0, tagId: null });
    expect(data.shortCode).toMatch(/^[A-Za-z0-9]{7}$/);
    expect(data.trackingUrl).toBe(`https://linecast.test/t/${data.shortCode}`);
  });

  it('tracked_link_base_url があればそれを土台にする（cookie と CSRF でも作れる）', async () => {
    await testDb()
      .insert(accountSettings)
      .values({ id: crypto.randomUUID(), lineAccountId: '__global__', key: 'tracked_link_base_url', value: JSON.stringify('https://go.example.jp'), createdAt: 'x', updatedAt: 'x' });
    const res = await call('POST', '/api/tracked-links', { ...cookieSession(member.apiKey), json: { name: 'A', originalUrl: 'https://example.com' } });
    expect(res.status).toBe(201);
    expect(res.json().data.trackingUrl).toMatch(/^https:\/\/go\.example\.jp\/t\//);
  });

  it('必須の欠けと http(s) 以外は 400', async () => {
    const missing = await call('POST', '/api/tracked-links', { bearer: member.apiKey, json: { name: '  ', originalUrl: 'https://a.test' } });
    expect(missing.status).toBe(400);
    expect(missing.json()).toEqual({ success: false, error: 'name and originalUrl are required' });
    const bad = await call('POST', '/api/tracked-links', { bearer: member.apiKey, json: { name: 'a', originalUrl: 'javascript:alert(1)' } });
    expect(bad.json()).toEqual({ success: false, error: 'originalUrl must be a valid http or https URL' });
  });

  it('未認証は 401', async () => {
    const res = await call('POST', '/api/tracked-links', { json: { name: 'a', originalUrl: 'https://a.test' } });
    expect(res.status).toBe(401);
  });
});

describe('GET /api/tracked-links と /:id', () => {
  it('一覧と、クリック履歴つきの1件', async () => {
    const link = await createLink();
    const friend = await createFriend({ displayName: 'Taro' });
    await testDb().insert(linkClicks).values({ id: crypto.randomUUID(), trackedLinkId: link.id, friendId: friend.id, clickedAt: '2026-01-01T00:00:00.000+09:00' });
    const list = await call('GET', '/api/tracked-links', { bearer: member.apiKey });
    expect(list.json().data).toHaveLength(1);
    const one = await call('GET', `/api/tracked-links/${link.id}`, { bearer: member.apiKey });
    expect(one.json().data.clicks).toEqual([
      expect.objectContaining({ friendId: friend.id, friendDisplayName: 'Taro', clickedAt: '2026-01-01T00:00:00.000+09:00' }),
    ]);
  });

  it('無い id は 404', async () => {
    const res = await call('GET', '/api/tracked-links/nope', { bearer: member.apiKey });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'Tracked link not found' });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/tracked-links')).status).toBe(401);
  });
});

describe('PATCH・DELETE /api/tracked-links/:id', () => {
  it('変えられる欄だけ更新し、originalUrl は変えない', async () => {
    const link = await createLink();
    const res = await call('PATCH', `/api/tracked-links/${link.id}`, {
      bearer: member.apiKey,
      json: { name: 'New', isActive: false, originalUrl: 'https://evil.test' },
    });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({ name: 'New', isActive: false, originalUrl: 'https://example.com/lp' });
  });

  it('isActive が真偽でなければ 400、無い id は 404', async () => {
    const link = await createLink();
    const bad = await call('PATCH', `/api/tracked-links/${link.id}`, { bearer: member.apiKey, json: { isActive: 'no' } });
    expect(bad.status).toBe(400);
    const missing = await call('PATCH', '/api/tracked-links/nope', { bearer: member.apiKey, json: { name: 'x' } });
    expect(missing.status).toBe(404);
  });

  it('消す。無い id は 404', async () => {
    const link = await createLink();
    const res = await call('DELETE', `/api/tracked-links/${link.id}`, { bearer: member.apiKey });
    expect(res.json()).toEqual({ success: true, data: null });
    const again = await call('DELETE', `/api/tracked-links/${link.id}`, { bearer: member.apiKey });
    expect(again.status).toBe(404);
  });

  it('未認証は 401', async () => {
    expect((await call('DELETE', '/api/tracked-links/x')).status).toBe(401);
  });
});

describe('GET /t/:linkId', () => {
  const browser = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1';

  it('署名の合う f なら友だちのクリックとして記録し、タグ・シナリオ・マイルを起こす', async () => {
    const tag = await createTag();
    const scenario = await createScenario();
    const link = await createLink({ tagId: tag.id, scenarioId: scenario.id });
    const friend = await createFriend();
    const fs = await signTrackedLinkFriend(link.shortCode, friend.id);
    const res = await call('GET', `/t/${link.shortCode}?f=${friend.id}&fs=${fs}`, { headers: { 'user-agent': browser } });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('https://example.com/lp');
    await flushWaitUntil();
    const clicks = await clicksOf(link.id);
    expect(clicks).toEqual([expect.objectContaining({ friendId: friend.id })]);
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id))).toHaveLength(1);
    expect(await testDb().select().from(friendScenarios).where(eq(friendScenarios.friendId, friend.id))).toHaveLength(1);
    const events = await testDb().select().from(engagementEvents).where(eq(engagementEvents.eventType, 'link_clicked'));
    expect(events).toHaveLength(1);
    const [row] = await testDb().select().from(trackedLinks).where(eq(trackedLinks.id, link.id));
    expect(row!.clickCount).toBe(1);
  });

  it('署名の無い f・合わない fs・lu は記録と転送だけで、友だちに何も起こさない', async () => {
    const tag = await createTag();
    const link = await createLink({ tagId: tag.id });
    const friend = await createFriend();
    for (const query of [`?f=${friend.id}`, `?f=${friend.id}&fs=AAAAAAAAAAAAAAAAAAAAAA`, `?lu=${friend.lineUserId}`]) {
      const res = await call('GET', `/t/${link.id}${query}`, { headers: { 'user-agent': browser } });
      expect(res.status).toBe(302);
    }
    await flushWaitUntil();
    const clicks = await clicksOf(link.id);
    expect(clicks).toHaveLength(3);
    expect(clicks.every((c) => c.friendId === null)).toBe(true);
    expect(await testDb().select().from(friendTags)).toHaveLength(0);
    expect(await testDb().select().from(engagementEvents)).toHaveLength(0);
  });

  it('検証が通った lt は友だちを特定し、通らない lt と lu は何も起こさない', async () => {
    setEnv({ LINE_LOGIN_CHANNEL_ID: '1234567890' });
    const tag = await createTag();
    const link = await createLink({ tagId: tag.id });
    const friend = await createFriend({ lineUserId: 'U-clicker' });
    mockLiffTokens({ 'good-token': 'U-clicker' });
    for (const query of ['?lt=good-token', '?lt=forged-token', '?lu=U-clicker']) {
      const res = await call('GET', `/t/${link.id}${query}`, { headers: { 'user-agent': browser } });
      expect(res.status).toBe(302);
    }
    await flushWaitUntil();
    const clicks = await clicksOf(link.id);
    expect(clicks.map((c) => c.friendId).sort()).toEqual([null, null, friend.id].sort());
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, friend.id))).toHaveLength(1);
    // lu は LINE に照会しない。照会したのは lt の 2 回だけ
    expect(lineApi.calls('POST', '/oauth2/v2.1/verify').map((r) => r.form().get('id_token'))).toEqual(['good-token', 'forged-token']);
  });

  it('リンクプレビューのボットには OGP を返し、記録しない', async () => {
    const account = await createLineAccount({ name: 'Shop', ogDefaultImageUrl: '/images/og.png' });
    const link = await createLink({ ogTitle: 'Sale <now>', lineAccountId: account.id });
    const res = await call('GET', `/t/${link.shortCode}`, { headers: { 'user-agent': 'facebookexternalhit/1.1' } });
    expect(res.status).toBe(200);
    expect(res.text).toContain('<meta property="og:title" content="Sale &lt;now&gt;">');
    expect(res.text).toContain('<meta property="og:site_name" content="Shop">');
    expect(res.text).toContain('content="https://linecast.test/images/og.png"');
    expect(res.text).toContain(`content="https://linecast.test/t/${link.shortCode}"`);
    await flushWaitUntil();
    expect(await clicksOf(link.id)).toHaveLength(0);
  });

  it('LINE の中のブラウザで印が無ければ、リンクのアカウントの LIFF を通す', async () => {
    setEnv({ WORKER_URL: 'https://worker.test' });
    const account = await createLineAccount({ liffId: '1234-abcd' });
    const link = await createLink({ lineAccountId: account.id });
    const ua = 'Mozilla/5.0 (iPhone) Line/14.0.0';
    const res = await call('GET', `/t/${link.shortCode}`, { headers: { 'user-agent': ua } });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`https://liff.line.me/1234-abcd?redirect=${encodeURIComponent(`https://worker.test/t/${link.shortCode}`)}`);
    // LIFF から lt（古い LIFF は lu）を付けて戻ったら転送する（ループしない。lt が通らなくても戻さない）
    for (const query of ['?lt=any', '?lu=Uxxx']) {
      const back = await call('GET', `/t/${link.shortCode}${query}`, { headers: { 'user-agent': ua } });
      expect(back.headers.get('location')).toBe('https://example.com/lp');
    }
  });

  it('LINE の中のブラウザでは、署名の無い f・合わない fs も LIFF で本人を確かめ直す。合う fs はそのまま転送する', async () => {
    setEnv({ WORKER_URL: 'https://worker.test' });
    const account = await createLineAccount({ liffId: '1234-abcd' });
    const link = await createLink({ lineAccountId: account.id });
    const other = await createLink({ lineAccountId: account.id, shortCode: 'Other99' });
    const friend = await createFriend();
    const ua = 'Mozilla/5.0 (iPhone) Line/14.0.0';
    const liff = `https://liff.line.me/1234-abcd?redirect=${encodeURIComponent(`https://worker.test/t/${link.shortCode}`)}`;
    const otherLinkSig = await signTrackedLinkFriend(other.shortCode, friend.id);
    for (const query of [`?f=${friend.id}`, `?f=${friend.id}&fs=AAAAAAAAAAAAAAAAAAAAAA`, `?f=${friend.id}&fs=${otherLinkSig}`]) {
      const res = await call('GET', `/t/${link.shortCode}${query}`, { headers: { 'user-agent': ua } });
      expect(res.headers.get('location')).toBe(liff);
    }
    const fs = await signTrackedLinkFriend(link.shortCode, friend.id);
    const ok = await call('GET', `/t/${link.shortCode}?f=${friend.id}&fs=${fs}`, { headers: { 'user-agent': ua } });
    expect(ok.headers.get('location')).toBe('https://example.com/lp');
    await flushWaitUntil();
    expect((await clicksOf(link.id)).map((c) => c.friendId)).toEqual([friend.id]);
  });

  it('アプリのドメインは JS で移動する HTML（Android の intent つき）', async () => {
    const link = await createLink({ originalUrl: 'https://x.com/someone' });
    const res = await call('GET', `/t/${link.shortCode}`, { headers: { 'user-agent': 'Mozilla/5.0 Line/14.0' } });
    expect(res.status).toBe(200);
    expect(res.text).toContain('intent://x.com/someone#Intent;scheme=https;package=com.twitter.android');
    await flushWaitUntil();
    expect(await clicksOf(link.id)).toHaveLength(1);
  });

  it('無効と未登録は 404、http(s) でない行き先は 400', async () => {
    const inactive = await createLink({ isActive: 0 });
    const res = await call('GET', `/t/${inactive.shortCode}`, { headers: { 'user-agent': browser } });
    expect(res.status).toBe(404);
    expect(res.json()).toEqual({ success: false, error: 'Link not found' });
    expect((await call('GET', '/t/zzzzzzz')).status).toBe(404);
    const js = await createLink({ shortCode: 'Js12345', originalUrl: 'javascript:alert(1)' });
    const bad = await call('GET', `/t/${js.shortCode}`, { headers: { 'user-agent': browser } });
    expect(bad.status).toBe(400);
    expect(bad.json()).toEqual({ success: false, error: 'Invalid link destination' });
  });
});
