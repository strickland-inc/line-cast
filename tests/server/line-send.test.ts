import { messagesLog } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { asc, eq } from 'void/db';
import {
  LineClient,
  LineMonthlyLimitError,
  LineSenderError,
  followersForBroadcastLog,
  resolveBroadcastSender,
  resolveSenderForFriend,
  resolveSenderForFriendId,
  sendAndLog,
} from '../../src/server/line';
import { createFriend, createLineAccount, lineApi, monthlyLimitReply, setEnv, testDb } from '../helpers';

const text = (t: string) => ({ type: 'text' as const, text: t });

async function logs() {
  return testDb().select().from(messagesLog).orderBy(asc(messagesLog.createdAt), asc(messagesLog.content));
}

describe('sendAndLog', () => {
  it('push を送り、messages_log に outgoing で残す（delivery_type は既定で NULL）', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    const result = await sendAndLog(
      new LineClient(account.channelAccessToken),
      { type: 'push', to: { friendId: friend.id, lineUserId: friend.lineUserId }, messages: [text('こんにちは')], retryKey: 'rk-push' },
      { source: 'manual', lineAccountId: account.id },
    );
    const req = lineApi.calls('POST', '/v2/bot/message/push')[0]!;
    expect(req.json()).toEqual({ to: friend.lineUserId, messages: [text('こんにちは')] });
    expect(req.headers['x-line-retry-key']).toBe('rk-push');

    const rows = await logs();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: result.logIds[0],
      friendId: friend.id,
      direction: 'outgoing',
      messageType: 'text',
      content: 'こんにちは',
      deliveryType: null,
      source: 'manual',
      lineAccountId: account.id,
      broadcastId: null,
    });
    expect(rows[0]!.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+09:00$/);
  });

  it('reply も残す（delivery_type reply）', async () => {
    const friend = await createFriend();
    await sendAndLog(new LineClient('t'), { type: 'reply', replyToken: 'rt-1', to: { friendId: friend.id }, messages: [text('a'), text('b')] }, { source: 'auto_reply' });
    expect(lineApi.calls('POST', '/v2/bot/message/reply')[0]!.json()).toEqual({ replyToken: 'rt-1', messages: [text('a'), text('b')] });
    const rows = await logs();
    expect(rows.map((r) => [r.content, r.deliveryType, r.source])).toEqual([
      ['a', 'reply', 'auto_reply'],
      ['b', 'reply', 'auto_reply'],
    ]);
  });

  it('multicast は宛先 × メッセージの行を残す。同じ宛先は1回', async () => {
    const friends = await Promise.all([createFriend(), createFriend(), createFriend()]);
    const to = friends.map((f) => ({ friendId: f.id, lineUserId: f.lineUserId }));
    await sendAndLog(new LineClient('t'), { type: 'multicast', to: [...to, to[0]!], messages: [text('x')], retryKey: 'rk-m' }, { source: 'broadcast', broadcastId: null });
    const req = lineApi.calls('POST', '/v2/bot/message/multicast')[0]!;
    expect(req.json().to).toEqual(friends.map((f) => f.lineUserId));
    expect(req.headers['x-line-retry-key']).toBe('rk-m');
    const rows = await logs();
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.friendId))).toEqual(new Set(friends.map((f) => f.id)));
    expect(rows.every((r) => r.deliveryType === null && r.source === 'broadcast')).toBe(true);
  });

  it('narrowcast は渡した友だちで残す', async () => {
    const a = await createFriend();
    const b = await createFriend();
    lineApi.on('POST', '/v2/bot/message/narrowcast', { status: 202, json: {}, headers: { 'x-line-request-id': 'nc-1' } });
    const result = await sendAndLog(
      new LineClient('t'),
      { type: 'narrowcast', messages: [text('n')], recipient: { type: 'audience', audienceGroupId: 1 }, logFriendIds: [a.id, b.id] },
      { source: 'broadcast', deliveryType: 'push' },
    );
    expect(result.requestId).toBe('nc-1');
    expect(lineApi.last()!.json()).toEqual({ messages: [text('n')], recipient: { type: 'audience', audienceGroupId: 1 } });
    const rows = await logs();
    expect(rows.map((r) => r.friendId).sort()).toEqual([a.id, b.id].sort());
    expect(rows.every((r) => r.deliveryType === 'push')).toBe(true);
  });

  it('broadcast は followersForBroadcastLog の友だちで残す', async () => {
    const account = await createLineAccount();
    const mine = await createFriend({ lineAccountId: account.id });
    const legacy = await createFriend({ lineAccountId: null });
    await createFriend({ lineAccountId: account.id, isFollowing: 0 });
    const other = await createLineAccount();
    await createFriend({ lineAccountId: other.id });

    const ids = await followersForBroadcastLog(account.id);
    expect(ids!.sort()).toEqual([mine.id, legacy.id].sort());
    await sendAndLog(new LineClient('t'), { type: 'broadcast', messages: [text('all')], logFriendIds: ids! }, { source: 'broadcast', lineAccountId: account.id });
    expect((await logs()).map((r) => r.friendId).sort()).toEqual([mine.id, legacy.id].sort());
  });

  it('テスト配信は delivery_type test', async () => {
    const f = await createFriend();
    await sendAndLog(new LineClient('t'), { type: 'push', to: { friendId: f.id, lineUserId: f.lineUserId }, messages: [text('【テスト配信】\nx')] }, { source: 'broadcast', deliveryType: 'test' });
    expect((await logs())[0]!.deliveryType).toBe('test');
  });

  it('flex と image はそのままの形で残す。logMessages で記録する本文を替えられる', async () => {
    const f = await createFriend();
    const flex = { type: 'flex' as const, altText: 'alt', contents: { type: 'bubble' as const, body: { type: 'box' } } };
    const image = { type: 'image' as const, originalContentUrl: 'https://x/o.png', previewImageUrl: 'https://x/p.png' };
    await sendAndLog(new LineClient('t'), { type: 'push', to: { friendId: f.id, lineUserId: f.lineUserId }, messages: [flex, image] }, { source: 'scenario', scenarioStepId: null });
    const rows = await testDb().select().from(messagesLog).where(eq(messagesLog.friendId, f.id));
    expect(rows.map((r) => [r.messageType, r.content]).sort()).toEqual(
      [
        ['flex', JSON.stringify(flex.contents)],
        ['image', JSON.stringify({ originalContentUrl: 'https://x/o.png', previewImageUrl: 'https://x/p.png' })],
      ].sort(),
    );

    await sendAndLog(new LineClient('t'), { type: 'push', to: { friendId: f.id, lineUserId: f.lineUserId }, messages: [text('tracked https://t/1')] }, { source: 'manual', logMessages: [text('original https://x')] });
    expect((await logs()).some((r) => r.content === 'original https://x')).toBe(true);
  });

  it('送信が失敗したら投げて、記録しない。月間上限は LineMonthlyLimitError', async () => {
    const f = await createFriend();
    lineApi.on('POST', '/v2/bot/message/push', monthlyLimitReply());
    await expect(
      sendAndLog(new LineClient('t'), { type: 'push', to: { friendId: f.id, lineUserId: f.lineUserId }, messages: [text('x')] }, { source: 'manual' }),
    ).rejects.toBeInstanceOf(LineMonthlyLimitError);
    expect(await logs()).toHaveLength(0);
  });

  it('送れたあとの記録の失敗は投げず、logError で返す', async () => {
    const result = await sendAndLog(
      new LineClient('t'),
      { type: 'push', to: { friendId: 'no-such-friend', lineUserId: 'U1' }, messages: [text('x')] },
      { source: 'manual' },
    );
    expect(lineApi.calls('POST', '/v2/bot/message/push')).toHaveLength(1);
    expect(result.logError).toBeDefined();
    expect(result.logIds).toEqual([]);
  });

  it('多い宛先も D1 の bind の上限を超えずに残す', async () => {
    const friends = [];
    for (let i = 0; i < 30; i++) friends.push(await createFriend());
    await sendAndLog(
      new LineClient('t'),
      { type: 'multicast', to: friends.map((f) => ({ friendId: f.id, lineUserId: f.lineUserId })), messages: [text('1'), text('2'), text('3')] },
      { source: 'broadcast' },
    );
    expect(await logs()).toHaveLength(90);
  });

  it('メッセージは 1〜5 件、multicast は 1〜500 人', async () => {
    const f = await createFriend();
    const to = { friendId: f.id, lineUserId: f.lineUserId };
    await expect(sendAndLog(new LineClient('t'), { type: 'push', to, messages: [] }, { source: 'manual' })).rejects.toBeInstanceOf(RangeError);
    await expect(
      sendAndLog(new LineClient('t'), { type: 'push', to, messages: Array.from({ length: 6 }, () => text('x')) }, { source: 'manual' }),
    ).rejects.toBeInstanceOf(RangeError);
    await expect(sendAndLog(new LineClient('t'), { type: 'multicast', to: [], messages: [text('x')] }, { source: 'manual' })).rejects.toBeInstanceOf(RangeError);
    expect(lineApi.requests).toHaveLength(0);
  });
});

describe('送信元のアカウント', () => {
  it('友だちのアカウントのトークンで送る', async () => {
    const account = await createLineAccount({ channelAccessToken: 'acct-token' });
    const friend = await createFriend({ lineAccountId: account.id });
    const sender = await resolveSenderForFriendId(friend.id);
    expect(sender!.lineAccountId).toBe(account.id);
    await sender!.client.push(friend.lineUserId, [text('x')]);
    expect(lineApi.last()!.headers.authorization).toBe('Bearer acct-token');
  });

  it('友だちのアカウントが無効かトークンが空なら止める（別の bot に落とさない）', async () => {
    const inactive = await createLineAccount({ isActive: 0 });
    await expect(resolveSenderForFriend({ lineAccountId: inactive.id })).rejects.toBeInstanceOf(LineSenderError);
    const empty = await createLineAccount({ channelAccessToken: '  ' });
    await expect(resolveSenderForFriend({ lineAccountId: empty.id })).rejects.toBeInstanceOf(LineSenderError);
    await expect(resolveSenderForFriend({ lineAccountId: 'missing' })).rejects.toBeInstanceOf(LineSenderError);
  });

  it('アカウントの無い友だちは、有効なアカウントがちょうど1つならそれ', async () => {
    const only = await createLineAccount({ channelAccessToken: 'only-token' });
    await createLineAccount({ isActive: 0 });
    const sender = await resolveSenderForFriend({ lineAccountId: null });
    expect(sender.lineAccountId).toBe(only.id);
  });

  it('アカウントの無い友だちは、有効なアカウントが 0 か 2 つ以上なら env のトークン', async () => {
    const none = await resolveSenderForFriend({ lineAccountId: null });
    expect(none.lineAccountId).toBeNull();
    await none.client.push('U1', [text('x')]);
    expect(lineApi.last()!.headers.authorization).toBe('Bearer test-env-channel-token');

    await createLineAccount();
    await createLineAccount();
    expect((await resolveSenderForFriend({ lineAccountId: null })).lineAccountId).toBeNull();
  });

  it('env のトークンも空なら止める', async () => {
    setEnv({ LINE_CHANNEL_ACCESS_TOKEN: '' });
    await expect(resolveSenderForFriend({ lineAccountId: null })).rejects.toBeInstanceOf(LineSenderError);
  });

  it('友だちが居なければ null', async () => {
    expect(await resolveSenderForFriendId('nope')).toBeNull();
  });

  it('一斉配信: 指定したアカウントが使えなければ、決まった文言で止める', async () => {
    const inactive = await createLineAccount({ isActive: 0 });
    await expect(resolveBroadcastSender(inactive.id)).rejects.toThrow('送信元アカウントが見つからないか、無効・未設定です。アカウント設定を確認してください。');
    const ok = await createLineAccount();
    expect((await resolveBroadcastSender(ok.id)).lineAccountId).toBe(ok.id);
  });

  it('一斉配信: 未指定で、アカウントが1つでもあれば止める。0 なら env', async () => {
    expect((await resolveBroadcastSender(null)).lineAccountId).toBeNull();
    await createLineAccount({ isActive: 0 });
    await expect(resolveBroadcastSender(null)).rejects.toThrow('送信元が未指定のため停止しました。送信元と配信状況を確認してください。');
  });

  it('broadcast の記録: アカウント不明で有効なアカウントが2つ以上なら null（記録できない）', async () => {
    await createLineAccount();
    await createLineAccount();
    expect(await followersForBroadcastLog(null)).toBeNull();
  });

  it('broadcast の記録: アカウント不明で有効なアカウントが1つ以下なら追従者全員', async () => {
    const a = await createFriend();
    await createFriend({ isFollowing: 0 });
    expect(await followersForBroadcastLog(null)).toEqual([a.id]);
  });
});
