// /admin/pools の loader と action（見るのは全員、変えるのは owner と admin）。
import { poolAccounts, trafficPools } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import * as page from '../../../pages/admin/pools/index.server';
import { createLineAccount, createStaff, testDb } from '../../helpers';
import { callPage, loadProps } from '../booking/page-app';

const now = '2026-11-26T10:00:00.000';

async function pool(slug: string, accountId: string) {
  const id = crypto.randomUUID();
  await testDb().insert(trafficPools).values({ id, slug, name: `プール ${slug}`, activeAccountId: accountId, isActive: 1, createdAt: now, updatedAt: now });
  await testDb().insert(poolAccounts).values({ id: crypto.randomUUID(), poolId: id, lineAccountId: accountId, isActive: 1 });
  return id;
}

describe('/admin/pools', () => {
  it('未ログインは /admin/login へ', async () => {
    expect((await callPage(page, 'GET', '/admin/pools')).status).toBe(302);
  });

  it('main を先頭にして全プールを出す。staff は見られるが canEdit は false', async () => {
    const a = await createLineAccount();
    await pool('zeta', a.id);
    await pool('main', a.id);
    const staff = await createStaff({ role: 'staff' });
    const props = await loadProps(page, '/admin/pools', { apiKey: staff.apiKey });
    expect(props.pools.map((p: { slug: string }) => p.slug)).toEqual(['main', 'zeta']);
    expect(props.pools[0]).toMatchObject({ isMain: true, accounts: [{ lineAccountId: a.id, isActive: true }] });
    expect(props.canEdit).toBe(false);
    const admin = await createStaff({ role: 'admin' });
    expect((await loadProps(page, '/admin/pools', { apiKey: admin.apiKey })).canEdit).toBe(true);
  });

  it('staff は作成も削除も 403', async () => {
    const a = await createLineAccount();
    const id = await pool('p1', a.id);
    const staff = await createStaff({ role: 'staff' });
    expect((await callPage(page, 'POST', '/admin/pools?create', { apiKey: staff.apiKey, json: { slug: 'x', name: 'x', activeAccountId: a.id } })).status).toBe(403);
    expect((await callPage(page, 'POST', '/admin/pools?delete', { apiKey: staff.apiKey, json: { id } })).status).toBe(403);
  });

  it('作成、アカウントの追加、一時停止、外す、削除', async () => {
    const a = await createLineAccount();
    const b = await createLineAccount();
    const admin = await createStaff({ role: 'admin' });
    const opts = { apiKey: admin.apiKey };
    expect((await callPage(page, 'POST', '/admin/pools?create', { ...opts, json: { slug: 'spring', name: '春', activeAccountId: a.id } })).status).toBeLessThan(300);
    const [created] = await testDb().select().from(trafficPools).where(eq(trafficPools.slug, 'spring'));
    expect(created).toBeDefined();

    expect((await callPage(page, 'POST', '/admin/pools?addAccount', { ...opts, json: { poolId: created!.id, lineAccountId: b.id } })).status).toBeLessThan(300);
    const dup = await callPage(page, 'POST', '/admin/pools?addAccount', { ...opts, json: { poolId: created!.id, lineAccountId: b.id } });
    expect(dup.status).toBe(409);
    expect(dup.json().error).toBe('このアカウントはすでにプールに入っています');

    const [member] = await testDb().select().from(poolAccounts).where(eq(poolAccounts.lineAccountId, b.id));
    expect((await callPage(page, 'POST', '/admin/pools?setAccountActive', { ...opts, json: { poolId: created!.id, poolAccountId: member!.id, isActive: false } })).status).toBeLessThan(300);
    expect((await testDb().select().from(poolAccounts).where(eq(poolAccounts.id, member!.id)))[0]!.isActive).toBe(0);

    expect((await callPage(page, 'POST', '/admin/pools?removeAccount', { ...opts, json: { poolId: created!.id, poolAccountId: member!.id } })).status).toBeLessThan(300);
    const again = await callPage(page, 'POST', '/admin/pools?removeAccount', { ...opts, json: { poolId: created!.id, poolAccountId: member!.id } });
    expect(again.status).toBe(404);

    expect((await callPage(page, 'POST', '/admin/pools?delete', { ...opts, json: { id: created!.id } })).status).toBeLessThan(300);
    expect(await testDb().select().from(trafficPools).where(eq(trafficPools.id, created!.id))).toHaveLength(0);
  });

  it('main は消せない。slug の重複と形の誤りは文で断る', async () => {
    const a = await createLineAccount();
    const mainId = await pool('main', a.id);
    const owner = await createStaff({ role: 'owner' });
    const del = await callPage(page, 'POST', '/admin/pools?delete', { apiKey: owner.apiKey, json: { id: mainId } });
    expect(del.status).toBe(400);
    expect(del.json().error).toBe('既定のプール（main）は削除できません');

    const dup = await callPage(page, 'POST', '/admin/pools?create', { apiKey: owner.apiKey, json: { slug: 'main', name: 'x', activeAccountId: a.id } });
    expect(dup.status).toBe(409);
    expect(dup.json().error).toBe('このslugは既に使われています');

    const bad = await callPage(page, 'POST', '/admin/pools?create', { apiKey: owner.apiKey, json: { slug: '春/x', name: '', activeAccountId: '' } });
    expect(bad.status).toBe(400);
    expect(bad.text).toContain('スラッグは半角の小文字');
  });
});
