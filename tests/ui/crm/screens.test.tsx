// メインの画面: ホーム、友だちリストと詳細、タグ管理、個別チャット。
// loader と action（認証、役割、選択中のアカウントでの絞り込み、入力の誤り）と、画面の主要な表示。
import { chats, friendTags, messagesLog, tags } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { and, eq } from 'void/db';
import ChatsPage from '../../../pages/admin/chats/index';
import * as chatsServer from '../../../pages/admin/chats/index.server';
import FriendDetailPage from '../../../pages/admin/friends/[id]';
import * as friendServer from '../../../pages/admin/friends/[id].server';
import FriendsPage from '../../../pages/admin/friends/index';
import * as friendsServer from '../../../pages/admin/friends/index.server';
import HomePage from '../../../pages/admin/index';
import * as homeServer from '../../../pages/admin/index.server';
import TagsPage from '../../../pages/admin/tags/index';
import * as tagsServer from '../../../pages/admin/tags/index.server';
import { threadItems } from '../../../src/ui/crm/ChatThread';
import { friendsHref, readFriendFilters } from '../../../src/ui/crm/friendsQuery';
import { formatRelative, messagePreview } from '../../../src/ui/crm/format';
import { createFriend, createLineAccount, lineApi, monthlyLimitReply, testDb } from '../../helpers';
import { logMessage, makeChat, makeTag, tagFriend } from '../../inbound/crm-fixtures';
import { callPage, staffWith } from './harness';
import { headingCheck, ssrPage } from './render';

const jstAgo = (minutes: number) => new Date(Date.now() + 9 * 3600_000 - minutes * 60_000).toISOString().slice(0, 23);

async function twoAccounts() {
  const a = await createLineAccount({ name: '見本の本店', displayOrder: 0 });
  const b = await createLineAccount({ name: '見本の支店', displayOrder: 1 });
  return { a, b };
}

// ─── 書式 ────────────────────────────────────────────────────────────

describe('書式と URL', () => {
  it('経過時間、抜粋、リッチメニュー切替', () => {
    const now = new Date('2026-11-26T12:00:00+09:00');
    expect(formatRelative('2026-11-26T11:59:40.000', now)).toBe('たった今');
    expect(formatRelative('2026-11-26T11:15:00.000+09:00', now)).toBe('45分前');
    expect(formatRelative('2026-11-26T09:00:00.000', now)).toBe('3時間前');
    expect(formatRelative('2026-11-24T09:00:00.000', now)).toBe('2日前');
    expect(messagePreview('image', '{}')).toBe('[画像]');
    expect(messagePreview('text', 'switch-to-0e0d3c38-1a2b-4c5d-8e9f-0123456789ab')).toBe('リッチメニュー切替');
  });

  it('友だちの条件は既定を書かず、ページは1以上', () => {
    expect(friendsHref({ search: '見本', handled: 'unhandled', sort: 'recent', page: 1 })).toBe(
      `/admin/friends?search=${encodeURIComponent('見本')}&handled=unhandled`,
    );
    expect(readFriendFilters(new URL('https://x/admin/friends?page=-3&sort=oldest'))).toMatchObject({ page: 1, sort: 'oldest' });
  });

  it('同じ日に続いたリッチメニュー切替を1行にまとめ、日付の区切りを入れる', () => {
    const sw = 'switch-to-0e0d3c38-1a2b-4c5d-8e9f-0123456789ab';
    const items = threadItems([
      { id: '1', direction: 'incoming', messageType: 'text', content: sw, createdAt: '2026-11-25T10:00:00.000' },
      { id: '2', direction: 'incoming', messageType: 'text', content: sw, createdAt: '2026-11-25T10:01:00.000' },
      { id: '3', direction: 'outgoing', messageType: 'text', content: 'はい', createdAt: '2026-11-26T09:00:00.000' },
    ]);
    expect(items.map((i) => i.kind)).toEqual(['date', 'switch', 'date', 'message']);
    expect(items[1]).toMatchObject({ count: 2 });
  });
});

// ─── ホーム ──────────────────────────────────────────────────────────

describe('/admin（ホーム）', () => {
  it('未ログインはログインへ', async () => {
    const res = await callPage(homeServer.loader, { staff: 'none' });
    expect(res.status).toBe(302);
    expect(res.location).toBe('/admin/login');
  });

  it('選択中のアカウントの未対応・友だちの追加数・予約中の配信を出す。LINE は呼ばない', async () => {
    const { a, b } = await twoAccounts();
    const f1 = await createFriend({ lineAccountId: a.id, createdAt: jstAgo(10), displayName: '見本 一郎' });
    await createFriend({ lineAccountId: a.id, createdAt: jstAgo(60 * 24 * 3) });
    await createFriend({ lineAccountId: a.id, createdAt: jstAgo(60 * 24 * 30) });
    await createFriend({ lineAccountId: b.id, createdAt: jstAgo(5) });
    await logMessage({ friendId: f1.id, content: '資料をください', createdAt: jstAgo(5) });

    const res = await callPage<homeServer.Props>(homeServer.loader, { accountId: a.id, path: '/admin' });
    expect(res.status).toBe(200);
    const { summary, account } = res.props;
    expect(account?.name).toBe('見本の本店');
    expect(summary?.friends).toEqual({ count: 3, addedToday: expect.any(Number), addedThisWeek: 2 });
    expect(summary?.unanswered.total).toBe(1);
    expect(summary?.unanswered.rows[0]?.lastIncomingContent).toBe('資料をください');
    expect(summary?.failed).toEqual([]);
    expect(res.props.line).toBeNull();
    expect(lineApi.calls()).toHaveLength(0);

    const root = ssrPage(<HomePage {...res.props} />);
    expect(headingCheck(root)).toEqual({ h1: ['ホーム'], ordered: true });
    expect(root.textContent).toContain('見本の本店 の今日の状態');
    expect(root.querySelector('a[href^="/admin/chats?friend="]')?.textContent).toContain('見本 一郎');
    expect(root.textContent).toContain('予約中・送信中の配信はありません。');
  });

  it('アカウントが無ければ登録へ案内する', async () => {
    const res = await callPage<homeServer.Props>(homeServer.loader, { path: '/admin' });
    expect(res.props.account).toBeNull();
    const root = ssrPage(<HomePage {...res.props} />);
    expect(root.textContent).toContain('LINE アカウントがありません');
  });
});

// ─── 友だち ──────────────────────────────────────────────────────────

describe('/admin/friends', () => {
  it('選択中のアカウントの友だちだけを、検索・タグ・未対応で絞り、20件ずつ出す', async () => {
    const { a, b } = await twoAccounts();
    const tag = await makeTag({ name: '見込み客' });
    for (let i = 0; i < 22; i++) {
      await createFriend({ lineAccountId: a.id, displayName: `見本 ${i}`, createdAt: `2026-11-${String(1 + i).padStart(2, '0')}T10:00:00.000` });
    }
    const target = await createFriend({ lineAccountId: a.id, displayName: '架空 花子', createdAt: '2026-11-25T10:00:00.000' });
    await createFriend({ lineAccountId: b.id, displayName: '架空 花子（支店）' });
    await tagFriend(target.id, tag.id);
    await makeChat({ friendId: target.id, status: 'unread' });

    const all = await callPage<friendsServer.Props>(friendsServer.loader, { accountId: a.id, path: '/admin/friends' });
    expect(all.props.list?.total).toBe(23);
    expect(all.props.list?.items).toHaveLength(20);
    expect(all.props.list?.items[0]?.displayName).toBe('架空 花子');

    const page2 = await callPage<friendsServer.Props>(friendsServer.loader, { accountId: a.id, path: '/admin/friends?page=2&sort=oldest' });
    expect(page2.props.list?.items.map((f) => f.displayName)).toEqual(['見本 20', '見本 21', '架空 花子']);

    for (const q of [`search=${encodeURIComponent('架空')}`, `tagId=${tag.id}`, 'handled=unhandled']) {
      const res = await callPage<friendsServer.Props>(friendsServer.loader, { accountId: a.id, path: `/admin/friends?${q}` });
      expect(res.props.list?.items.map((f) => f.id)).toEqual([target.id]);
    }

    const root = ssrPage(<FriendsPage {...all.props} />, { path: '/admin/friends' });
    expect(headingCheck(root).h1).toEqual(['友だちリスト']);
    expect(root.textContent).toContain('23 件');
    expect(root.textContent).toContain('1–20件 / 全23件');
    expect(root.querySelector(`a[href="/admin/chats?friend=${target.id}"]`)).not.toBeNull();
    expect(root.textContent).toContain('未対応');
  });

  it('0件なら案内、読めなければ失敗の表示', async () => {
    const { a } = await twoAccounts();
    const res = await callPage<friendsServer.Props>(friendsServer.loader, { accountId: a.id, path: '/admin/friends?search=none' });
    const root = ssrPage(<FriendsPage {...res.props} />, { path: '/admin/friends' });
    expect(root.textContent).toContain('友だちが見つかりません');
    const failed = ssrPage(<FriendsPage {...res.props} list={null} failed />, { path: '/admin/friends' });
    expect(failed.textContent).toContain('友だちを読み込めませんでした');
  });

  it('タグの付け外しは staff でもできる。ほかのアカウントの友だちは 404', async () => {
    const { a, b } = await twoAccounts();
    const tag = await makeTag();
    const mine = await createFriend({ lineAccountId: a.id });
    const other = await createFriend({ lineAccountId: b.id });
    const staff = await staffWith('staff');

    const add = await callPage(friendsServer.actions.addTag, { method: 'POST', staff, accountId: a.id, json: { friendId: mine.id, tagId: tag.id } });
    expect(add.ok).toBe(true);
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, mine.id))).toHaveLength(1);

    const remove = await callPage(friendsServer.actions.removeTag, { method: 'POST', staff, accountId: a.id, json: { friendId: mine.id, tagId: tag.id } });
    expect(remove.ok).toBe(true);
    expect(await testDb().select().from(friendTags).where(eq(friendTags.friendId, mine.id))).toHaveLength(0);

    const denied = await callPage(friendsServer.actions.addTag, { method: 'POST', staff, accountId: a.id, json: { friendId: other.id, tagId: tag.id } });
    expect(denied.status).toBe(404);
    const missingTag = await callPage(friendsServer.actions.addTag, { method: 'POST', staff, accountId: a.id, json: { friendId: mine.id, tagId: 'nope' } });
    expect(missingTag.status).toBe(404);
    const invalid = await callPage(friendsServer.actions.addTag, { method: 'POST', staff, accountId: a.id, json: { friendId: mine.id } });
    expect(invalid.status).toBe(422);
    const anon = await callPage(friendsServer.actions.addTag, { method: 'POST', staff: 'none', json: { friendId: mine.id, tagId: tag.id } });
    expect(anon.status).toBe(303);
  });

  it('詳細: プロフィール、タグ、メモ、フォームの回答。ほかのアカウントの友だちは 404', async () => {
    const { a, b } = await twoAccounts();
    const f = await createFriend({ lineAccountId: a.id, displayName: '架空 花子', metadata: JSON.stringify({ 会員番号: 'A-001' }) });
    const tag = await makeTag({ name: '要フォロー' });
    await tagFriend(f.id, tag.id);
    await makeChat({ friendId: f.id, status: 'in_progress', notes: '電話希望' });
    const other = await createFriend({ lineAccountId: b.id });

    const res = await callPage<friendServer.Props>((c) => {
      c.req.param = (() => ({ id: f.id })) as never;
      return friendServer.loader(c);
    }, { accountId: a.id, path: `/admin/friends/${f.id}` });
    expect(res.status).toBe(200);
    expect(res.props.panel.friend.tags.map((t) => t.name)).toEqual(['要フォロー']);
    expect(res.props.panel.chat).toEqual({ status: 'in_progress', notes: '電話希望' });
    expect(res.props.richMenu).toBeNull();
    const root = ssrPage(<FriendDetailPage {...res.props} />);
    expect(headingCheck(root)).toEqual({ h1: ['架空 花子さんの詳細'], ordered: true });
    expect(root.textContent).toContain('会員番号');
    expect(root.textContent).toContain('電話希望');

    const missing = await callPage((c) => {
      c.req.param = (() => ({ id: other.id })) as never;
      return friendServer.loader(c);
    }, { accountId: a.id });
    expect(missing.status).toBe(404);
  });
});

// ─── タグ ────────────────────────────────────────────────────────────

describe('/admin/tags', () => {
  it('一覧は全アカウント共通で友だち数つき。staff にはマイル設定と削除を出さない', async () => {
    const tag = await makeTag({ name: '見込み客' });
    const f = await createFriend();
    await tagFriend(f.id, tag.id);
    const staff = await callPage<tagsServer.Props>(tagsServer.loader, { staff: await staffWith('staff') });
    expect(staff.props.canManage).toBe(false);
    expect(staff.props.tags[0]).toMatchObject({ name: '見込み客', friendCount: 1 });
    const root = ssrPage(<TagsPage {...staff.props} />);
    expect(headingCheck(root).h1).toEqual(['タグ管理']);
    const buttonTexts = (r: HTMLElement) => Array.from(r.querySelectorAll('table button')).map((b) => b.textContent ?? '');
    expect(buttonTexts(root)).toEqual([]);
    expect(root.textContent).toContain('オーナーと管理者だけ');
    const admin = await callPage<tagsServer.Props>(tagsServer.loader, { staff: await staffWith('admin') });
    expect(admin.props.canManage).toBe(true);
    expect(buttonTexts(ssrPage(<TagsPage {...admin.props} />))).toEqual(['マイル設定（見込み客）', '削除（見込み客）']);
  });

  it('作成: 空と重複は欄の誤り。staff でも作れる', async () => {
    const staff = await staffWith('staff');
    await makeTag({ name: '既存' });
    const empty = await callPage(tagsServer.actions.create, { method: 'POST', staff, json: { name: ' ', color: '#0B8A40' } });
    expect(empty.errors.name).toBe('タグ名を入力してください。');
    const dup = await callPage(tagsServer.actions.create, { method: 'POST', staff, json: { name: '既存', color: '#0B8A40' } });
    expect(dup.errors.name).toBe('タグ「既存」は既に存在します。');
    const badColor = await callPage(tagsServer.actions.create, { method: 'POST', staff, json: { name: '新規', color: 'red' } });
    expect(badColor.errors.color).toBeDefined();
    const ok = await callPage(tagsServer.actions.create, { method: 'POST', staff, json: { name: '新規', color: '#10B981' } });
    expect(ok.ok).toBe(true);
    expect(await testDb().select().from(tags).where(eq(tags.name, '新規'))).toHaveLength(1);
  });

  it('マイル設定: owner・admin だけ。誤りは欄ごとに文で返し、倍率は bps で保存する', async () => {
    const tag = await makeTag();
    const staff = await callPage(tagsServer.actions.saveMileage, { method: 'POST', staff: await staffWith('staff'), json: { tagId: tag.id, rewardMiles: '1' } });
    expect(staff.status).toBe(403);
    const admin = await staffWith('admin');
    const bad = await callPage(tagsServer.actions.saveMileage, {
      method: 'POST',
      staff: admin,
      json: { tagId: tag.id, rewardMiles: '-1', referralRewardMiles: '1.5', multiplier: '20', multiplierPriority: 'x' },
    });
    expect(Object.keys(bad.errors).sort()).toEqual(['multiplier', 'multiplierPriority', 'referralRewardMiles', 'rewardMiles']);
    const good = await callPage(tagsServer.actions.saveMileage, {
      method: 'POST',
      staff: admin,
      json: { tagId: tag.id, rewardMiles: '１０', referralRewardMiles: '0', multiplier: '1.5', multiplierPriority: '2' },
    });
    expect(good.ok).toBe(true);
    const [row] = await testDb().select().from(tags).where(eq(tags.id, tag.id));
    expect(row).toMatchObject({ mileageReward: 10, mileageMultiplierBps: 15000, mileageMultiplierPriority: 2 });
  });

  it('削除: staff は 403、admin は消せる', async () => {
    const tag = await makeTag();
    const denied = await callPage(tagsServer.actions.delete, { method: 'POST', staff: await staffWith('staff'), json: { tagId: tag.id } });
    expect(denied.status).toBe(403);
    const ok = await callPage(tagsServer.actions.delete, { method: 'POST', staff: await staffWith('admin'), json: { tagId: tag.id } });
    expect(ok.ok).toBe(true);
    expect(await testDb().select().from(tags).where(eq(tags.id, tag.id))).toHaveLength(0);
  });
});

// ─── 個別チャット ──────────────────────────────────────────────────────

describe('/admin/chats', () => {
  async function seedChats() {
    const { a, b } = await twoAccounts();
    const waiting = await createFriend({ lineAccountId: a.id, displayName: '見本 待ち' });
    const done = await createFriend({ lineAccountId: a.id, displayName: '見本 済み' });
    const other = await createFriend({ lineAccountId: b.id, displayName: '支店の人' });
    await logMessage({ friendId: waiting.id, content: '質問です', createdAt: jstAgo(5) });
    await makeChat({ friendId: waiting.id, status: 'unread' });
    await logMessage({ friendId: done.id, direction: 'outgoing', source: 'manual', content: '回答しました', createdAt: jstAgo(30) });
    await makeChat({ friendId: done.id, status: 'resolved' });
    await logMessage({ friendId: other.id, content: '支店へ', createdAt: jstAgo(1) });
    return { a, b, waiting, done, other };
  }

  it('一覧は選択中のアカウントだけ。状態と未対応のみで絞る', async () => {
    const { a, waiting, done } = await seedChats();
    const all = await callPage<chatsServer.Props>(chatsServer.loader, { accountId: a.id, path: '/admin/chats' });
    expect(all.props.list?.map((r) => r.friendId)).toEqual([waiting.id, done.id]);
    expect(all.props.versions?.list).toBeTruthy();
    const resolved = await callPage<chatsServer.Props>(chatsServer.loader, { accountId: a.id, path: '/admin/chats?status=resolved' });
    expect(resolved.props.list?.map((r) => r.friendId)).toEqual([done.id]);
    const unanswered = await callPage<chatsServer.Props>(chatsServer.loader, { accountId: a.id, path: '/admin/chats?unanswered=1&status=resolved' });
    expect(unanswered.props.list?.map((r) => r.friendId)).toEqual([waiting.id]);

    const root = ssrPage(<ChatsPage {...all.props} />, { path: '/admin/chats', shared: { adminShell: { unansweredCount: 1 } } });
    expect(headingCheck(root)).toEqual({ h1: ['個別チャット'], ordered: true });
    expect(root.textContent).toContain('チャットを選択してください');
    expect(root.textContent).toContain('未対応のみ（1 件）');
  });

  it('?friend= で会話と右の欄を出す。一覧に無い会話も先頭に差し込み、送信欄を出す', async () => {
    const { a, done } = await seedChats();
    const res = await callPage<chatsServer.Props>(chatsServer.loader, { accountId: a.id, path: `/admin/chats?unanswered=1&friend=${done.id}` });
    const thread = res.props.thread as { detail: { messages: unknown[] } };
    expect(thread.detail.messages).toHaveLength(1);
    expect(res.props.versions?.thread).toBeTruthy();
    const root = ssrPage(<ChatsPage {...res.props} />, { path: '/admin/chats' });
    expect(root.querySelector('#chat-thread-title')?.textContent).toBe('見本 済み');
    expect(root.querySelector('a[aria-current="true"]')?.textContent).toContain('見本 済み');
    expect(root.querySelector('textarea')).not.toBeNull();
    expect(Array.from(root.querySelectorAll('label')).map((l) => l.textContent)).toContain('メッセージ');
    expect(headingCheck(root).ordered).toBe(true);
  });

  it('ほかのアカウントの友だちは会話を出さず、そのアカウントへ切り替えて開く案内を出す', async () => {
    const { a, b, other } = await seedChats();
    const res = await callPage<chatsServer.Props>(chatsServer.loader, { accountId: a.id, path: `/admin/chats?friend=${other.id}` });
    expect(res.props.thread).toEqual({ missing: true, otherAccount: { id: b.id, name: b.name } });
    const root = ssrPage(<ChatsPage {...res.props} />, { path: '/admin/chats' });
    expect(root.querySelector('#chat-thread-title')).toBeNull();
    const form = root.querySelector('form[action="/admin/select-account"]');
    expect(form?.querySelector('input[name="accountId"]')?.getAttribute('value')).toBe(b.id);
    expect(form?.querySelector('input[name="returnTo"]')?.getAttribute('value')).toBe(`/admin/chats?friend=${other.id}`);
    const gone = await callPage<chatsServer.Props>(chatsServer.loader, { accountId: a.id, path: '/admin/chats?friend=no-such-friend' });
    expect(gone.props.thread).toEqual({ missing: true });
    const send = await callPage(chatsServer.actions.send, { method: 'POST', accountId: a.id, json: { friendId: other.id, content: 'x' } });
    expect(send.status).toBe(404);
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(0);
  });

  it('送信: 空と不正な画像 URL は欄の誤り。文字は push して記録し、対応中にする', async () => {
    const { a, waiting } = await seedChats();
    const staff = await staffWith('staff');
    const empty = await callPage(chatsServer.actions.send, { method: 'POST', staff, accountId: a.id, json: { friendId: waiting.id, content: '  ' } });
    expect(empty.errors.content).toBe('メッセージを入力するか、画像を選んでください。');
    const badUrl = await callPage(chatsServer.actions.send, { method: 'POST', staff, accountId: a.id, json: { friendId: waiting.id, content: '', imageUrl: 'http://x' } });
    expect(badUrl.errors.imageUrl).toBeDefined();
    expect(lineApi.calls()).toHaveLength(0);

    const ok = await callPage(chatsServer.actions.send, {
      method: 'POST',
      staff,
      accountId: a.id,
      json: { friendId: waiting.id, content: 'ご返信します', imageUrl: 'https://img.example.test/a.png' },
    });
    expect(ok.ok).toBe(true);
    const pushes = lineApi.calls('POST', '/v2/bot/message/push');
    expect(pushes.map((p) => p.json().messages[0].type)).toEqual(['image', 'text']);
    const [chat] = await testDb().select().from(chats).where(eq(chats.friendId, waiting.id));
    expect(chat?.status).toBe('in_progress');
    const logged = await testDb()
      .select()
      .from(messagesLog)
      .where(and(eq(messagesLog.friendId, waiting.id), eq(messagesLog.direction, 'outgoing')));
    expect(logged.map((m) => m.messageType).sort()).toEqual(['image', 'text']);
  });

  it('送信: LINE の月間上限は理由を文で返す', async () => {
    const { a, waiting } = await seedChats();
    lineApi.on('POST', '/v2/bot/message/push', monthlyLimitReply());
    const res = await callPage(chatsServer.actions.send, { method: 'POST', accountId: a.id, json: { friendId: waiting.id, content: 'こんにちは' } });
    expect(res.status).toBe(422);
    expect(res.message).toContain('月間の送信上限');
  });

  it('状態とメモを変える（staff でもできる）。値の誤りは 422', async () => {
    const { a, waiting } = await seedChats();
    const staff = await staffWith('staff');
    const status = await callPage(chatsServer.actions.setStatus, { method: 'POST', staff, accountId: a.id, json: { friendId: waiting.id, status: 'resolved' } });
    expect(status.ok).toBe(true);
    const notes = await callPage(chatsServer.actions.saveNotes, { method: 'POST', staff, accountId: a.id, json: { friendId: waiting.id, notes: '折り返し済み' } });
    expect(notes.ok).toBe(true);
    const [chat] = await testDb().select().from(chats).where(eq(chats.friendId, waiting.id));
    expect(chat).toMatchObject({ status: 'resolved', notes: '折り返し済み' });
    const bad = await callPage(chatsServer.actions.setStatus, { method: 'POST', staff, accountId: a.id, json: { friendId: waiting.id, status: 'closed' } });
    expect(bad.status).toBe(422);
  });
});
