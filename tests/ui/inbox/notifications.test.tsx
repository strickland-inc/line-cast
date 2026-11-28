// /admin/notifications: 認証（全員）、全アカウント横断、絞り込みと50件ごとのページ、プレビューの形、
// 自動更新（30秒、5分で止まる、再開）、画面の主要な表示。
import { autoReplies, chats, messagesLog } from '@schema';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import NotificationsPage from '../../../pages/admin/notifications/index';
import { loader, type Props } from '../../../pages/admin/notifications/index.server';
import { inboxPreview, loadInbox } from '../../../src/server/inbound/inbox-views';
import { formatWait, formatWaitAgo, inboxHref, parseInboxFilters } from '../../../src/ui/inbox/inboxQuery';
import { PollingStatus } from '../../../src/ui/inbox/PollingStatus';
import { useInboxPolling } from '../../../src/ui/inbox/useInboxPolling';
import { toJstString } from '../../../src/server/time';
import { createFriend, createLineAccount, testDb } from '../../helpers';
import { callPage, staffWith } from '../analytics/harness';
import { headingOrderOk, headings, mountPage, ssrPage } from '../analytics/render';

const NOW = new Date('2026-11-28T06:00:00.000Z');
const ago = (minutes: number) => toJstString(new Date(NOW.getTime() - minutes * 60_000));

async function incoming(friendId: string, accountId: string, minutes: number, content = 'こんにちは', type = 'text') {
  await testDb().insert(messagesLog).values({
    id: crypto.randomUUID(),
    friendId,
    direction: 'incoming',
    messageType: type,
    content,
    lineAccountId: accountId,
    createdAt: ago(minutes),
  });
}

async function seed() {
  const a1 = await createLineAccount({ name: '本店' });
  const a2 = await createLineAccount({ name: '支店' });
  const f1 = await createFriend({ displayName: '青木 花子', lineAccountId: a1.id });
  const f2 = await createFriend({ displayName: '伊藤 太郎', lineAccountId: a2.id });
  const f3 = await createFriend({ displayName: null, lineAccountId: a1.id });
  await incoming(f1.id, a1.id, 5, 'こんにちは');
  await incoming(f2.id, a2.id, 120, '予約を変えたい');
  await incoming(f3.id, a1.id, 30, '{"originalContentUrl":"https://example.test/a.png","previewImageUrl":"https://example.test/p.png"}', 'image');
  return { a1, a2, f1, f2, f3 };
}

describe('部品の関数', () => {
  it('プレビューは text 80字、画像はサムネイル、ほかはラベル', () => {
    expect(inboxPreview('text', 'あ'.repeat(100))).toEqual({ kind: 'text', text: `${'あ'.repeat(80)}…` });
    expect(inboxPreview('text', 'short')).toEqual({ kind: 'text', text: 'short' });
    expect(inboxPreview('image', '{"previewImageUrl":"https://example.test/p.png"}')).toEqual({ kind: 'image', src: 'https://example.test/p.png' });
    expect(inboxPreview('image', '{"previewImageUrl":"javascript:alert(1)"}')).toEqual({ kind: 'label', label: '画像' });
    expect(inboxPreview('sticker', '{}')).toEqual({ kind: 'label', label: 'スタンプ' });
    expect(inboxPreview('location', '[位置情報]')).toEqual({ kind: 'label', label: '位置情報' });
  });

  it('条件の読み書きと待ち時間の文', () => {
    const q = new URLSearchParams('q=%20青木%20&long=1&account=a1&page=3');
    expect(parseInboxFilters((n) => q.get(n))).toEqual({ q: '青木', longWaitOnly: true, account: 'a1', page: 3 });
    expect(parseInboxFilters(() => 'x')).toMatchObject({ page: 1, longWaitOnly: false });
    expect(inboxHref({ q: '青木', longWaitOnly: true, page: 2 })).toBe('/admin/notifications?q=%E9%9D%92%E6%9C%A8&long=1&page=2');
    expect(inboxHref({})).toBe('/admin/notifications');
    expect([formatWait(0), formatWait(5), formatWait(130), formatWait(3000)]).toEqual(['たった今', '5分', '2時間', '2日']);
    expect([formatWaitAgo(0), formatWaitAgo(5)]).toEqual(['たった今', '5分前']);
  });
});

describe('loadInbox', () => {
  it('全アカウント横断で数え、アカウント別の件数と最も長い待ち時間を返す', async () => {
    await seed();
    const view = await loadInbox({ q: '', longWaitOnly: false, account: '', page: 1 }, NOW);
    expect(view.total).toBe(3);
    expect(view.oldestWaitMinutes).toBe(120);
    expect(view.byAccount.map((a) => [a.accountName, a.count]).sort()).toEqual([['支店', 1], ['本店', 2]]);
    expect(view.accounts.map((a) => a.name)).toEqual(['支店', '本店'].sort((a, b) => a.localeCompare(b)));
    expect(view.rows.map((r) => r.waitMinutes)).toEqual([5, 30, 120]);
  });

  it('名前、1時間以上、アカウントで絞る。総数は絞る前のまま', async () => {
    const { a2 } = await seed();
    const base = { q: '', longWaitOnly: false, account: '', page: 1 };
    expect((await loadInbox({ ...base, q: '青木' }, NOW)).rows.map((r) => r.displayName)).toEqual(['青木 花子']);
    const long = await loadInbox({ ...base, longWaitOnly: true }, NOW);
    expect(long.rows.map((r) => r.displayName)).toEqual(['伊藤 太郎']);
    expect(long.total).toBe(3);
    expect((await loadInbox({ ...base, account: a2.id }, NOW)).filteredTotal).toBe(1);
  });

  it('50件ごとにページを分け、範囲を越えたページは最後に寄せる', async () => {
    const a = await createLineAccount({ name: '本店' });
    for (let i = 0; i < 60; i++) {
      const f = await createFriend({ displayName: `友だち${i}`, lineAccountId: a.id });
      await incoming(f.id, a.id, i + 1);
    }
    const p1 = await loadInbox({ q: '', longWaitOnly: false, account: '', page: 1 }, NOW);
    expect([p1.rows.length, p1.pageCount, p1.filteredTotal]).toEqual([50, 2, 60]);
    const p2 = await loadInbox({ q: '', longWaitOnly: false, account: '', page: 2 }, NOW);
    expect(p2.rows.length).toBe(10);
    expect((await loadInbox({ q: '', longWaitOnly: false, account: '', page: 9 }, NOW)).filters.page).toBe(2);
  });

  it('機械の返信が最後の受信より後にあれば「auto返答済」。人の返事があれば出ない。解決済みも出ない', async () => {
    const { a1, f1, f2 } = await seed();
    await testDb().insert(messagesLog).values({
      id: 'auto-1', friendId: f1.id, direction: 'outgoing', messageType: 'text', content: '自動返信', source: 'auto_reply', deliveryType: 'push', lineAccountId: a1.id, createdAt: ago(3),
    });
    await testDb().insert(messagesLog).values({
      id: 'manual-1', friendId: f2.id, direction: 'outgoing', messageType: 'text', content: '人の返事', source: 'manual', lineAccountId: a1.id, createdAt: ago(60),
    });
    await testDb().insert(autoReplies).values({ id: 'ar', keyword: 'ZZZ', matchType: 'exact', responseType: 'text', responseContent: 'x' });
    const view = await loadInbox({ q: '', longWaitOnly: false, account: '', page: 1 }, NOW);
    expect(view.rows.find((r) => r.friendId === f1.id)!.autoReplied).toBe(true);
    expect(view.rows.some((r) => r.friendId === f2.id)).toBe(false);
    await testDb().insert(chats).values({ id: 'c1', friendId: f1.id, status: 'resolved' });
    expect((await loadInbox({ q: '', longWaitOnly: false, account: '', page: 1 }, NOW)).rows.some((r) => r.friendId === f1.id)).toBe(false);
  });
});

describe('loader', () => {
  it('ログインしていなければ /admin/login へ。staff も開ける', async () => {
    expect((await callPage(loader, { staff: 'none' })).status).toBe(302);
    await seed();
    const res = await callPage<Props>(loader, { staff: await staffWith('staff') });
    expect(res.status).toBe(200);
    expect(res.props.total).toBe(3);
  });

  it('サイドバーで選んだアカウントでは絞らない。query で絞る', async () => {
    const { a1, a2 } = await seed();
    const all = await callPage<Props>(loader, { accountId: a1.id, path: '/admin/notifications' });
    expect(all.props.total).toBe(3);
    expect(all.props.rows).toHaveLength(3);
    const filtered = await callPage<Props>(loader, { path: `/admin/notifications?account=${a2.id}&long=1&page=-4` });
    expect(filtered.props.rows.map((r) => r.displayName)).toEqual(['伊藤 太郎']);
    expect(filtered.props.filters).toMatchObject({ account: a2.id, longWaitOnly: true, page: 1 });
    expect(filtered.props.loadFailed).toBe(false);
  });
});

describe('画面', () => {
  const row = (over: Partial<Props['rows'][number]> = {}): Props['rows'][number] => ({
    friendId: 'f1',
    displayName: '青木 花子',
    pictureUrl: null,
    accountId: 'a1',
    accountName: '本店',
    autoReplied: false,
    preview: { kind: 'text', text: 'こんにちは' },
    lastIncomingAt: '2026-11-28T14:00:00.000+09:00',
    waitMinutes: 5,
    ...over,
  });
  const props: Props = {
    total: 3,
    oldestWaitMinutes: 120,
    byAccount: [{ accountId: 'a1', accountName: '本店', count: 2 }, { accountId: 'a2', accountName: '支店', count: 1 }],
    accounts: [{ id: 'a1', name: '本店' }, { id: 'a2', name: '支店' }],
    filters: { q: '', longWaitOnly: false, account: '', page: 1 },
    filteredTotal: 3,
    pageCount: 1,
    rows: [
      row(),
      row({ friendId: 'f2', displayName: null, autoReplied: true, waitMinutes: 120, preview: { kind: 'image', src: 'https://example.test/p.png' } }),
      row({ friendId: 'f3', preview: { kind: 'label', label: 'スタンプ' }, waitMinutes: 0 }),
    ],
    capped: false,
    fetchedAt: '15:00',
    loadFailed: false,
  };

  it('h1 は1つ。サマリー3枚、行は個別チャットへのリンク、1時間以上は文字でも示す', () => {
    const { root } = ssrPage(<NotificationsPage {...props} />, { path: '/admin/notifications' });
    const h = headings(root);
    expect(h.h1).toEqual(['未対応']);
    expect(headingOrderOk(h.levels)).toBe(true);
    const text = root.textContent ?? '';
    expect(text).toContain('最も長い待ち時間');
    expect(text).toContain('2時間');
    expect(text).toContain('本店 2人');
    const links = [...root.querySelectorAll('a.lc-inbox-row')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/admin/chats?friend=f1&unanswered=1', '/admin/chats?friend=f2&unanswered=1', '/admin/chats?friend=f3&unanswered=1']);
    expect(text).toContain('(名前なし)');
    expect(text).toContain('auto返答済');
    expect(text).toContain('1時間以上');
    expect(text).toContain('たった今');
    expect(text).toContain('[スタンプ]');
    expect(root.querySelector('img.lc-inbox-row__image')!.getAttribute('alt')).toBe('送られた画像');
  });

  it('絞り込みの欄には見える label がある', () => {
    const { root } = ssrPage(<NotificationsPage {...props} />, { path: '/admin/notifications' });
    for (const input of root.querySelectorAll('form[role="search"] input:not([type="hidden"]), form[role="search"] select')) {
      expect(root.querySelector(`label[for="${input.id}"]`), input.outerHTML).not.toBeNull();
    }
  });

  it('空、絞り込みで空、上限、失敗', () => {
    expect(ssrPage(<NotificationsPage {...props} total={0} oldestWaitMinutes={null} byAccount={[]} filteredTotal={0} rows={[]} />).root.textContent).toContain('未対応はありません');
    const none = ssrPage(<NotificationsPage {...props} filters={{ ...props.filters, q: 'x' }} filteredTotal={0} rows={[]} />).root.textContent ?? '';
    expect(none).toContain('条件に合う未対応はありません');
    expect(none).toContain('条件をクリア');
    expect(ssrPage(<NotificationsPage {...props} capped />).root.textContent).toContain('表示上限に到達しました');
    const failed = ssrPage(<NotificationsPage {...props} rows={[]} loadFailed />).root;
    expect(failed.querySelector('[role="alert"]')!.textContent).toContain('読み込めませんでした');
  });

  it('50件を超えるとページ送りを出す', () => {
    const { root } = ssrPage(<NotificationsPage {...props} filteredTotal={120} pageCount={3} filters={{ ...props.filters, page: 2 }} />, { path: '/admin/notifications' });
    expect(root.querySelector('nav[aria-label="未対応のページ送り"]')!.textContent).toContain('51〜53件 / 全120件');
    expect(root.querySelector('a[rel="next"]')!.getAttribute('href')).toBe('/admin/notifications?page=3');
  });
});

describe('自動更新', () => {
  afterEach(() => vi.useRealTimers());

  function Probe() {
    const polling = useInboxPolling(30_000, 5 * 60_000);
    return <PollingStatus state={polling.state} onResume={polling.resume} />;
  }

  it('30秒ごとに loader を動かし直し、5分操作が無いと止めて、再開で動かし直す', async () => {
    vi.useFakeTimers();
    const { container, router } = mountPage(<Probe />);
    expect(container.textContent).toBe('');
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(router.refresh).toHaveBeenCalledTimes(2);
    // 操作が無いまま5分を過ぎる
    await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000));
    expect(container.textContent).toContain('自動更新を一時停止中');
    const stopped = router.refresh.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(120_000));
    expect(router.refresh.mock.calls.length).toBe(stopped);
    const resume = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('再開'))!;
    await act(async () => resume.click());
    expect(router.refresh.mock.calls.length).toBe(stopped + 1);
    expect(container.textContent).toBe('');
  });

  it('操作があれば止まらない', async () => {
    vi.useFakeTimers();
    const { container } = mountPage(<Probe />);
    for (let i = 0; i < 12; i++) {
      await act(async () => {
        window.dispatchEvent(new Event('pointermove'));
        await vi.advanceTimersByTimeAsync(30_000);
      });
    }
    expect(container.textContent).toBe('');
  });
});
