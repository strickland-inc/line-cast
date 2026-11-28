import { chats, messagesLog } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, createFriend, createLineAccount, createStaff, lineApi, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { jstMinutesAgo, logMessage, makeAutoReply, makeChat, makeOperator } from './crm-fixtures';

const bearer = FAKE_ENV_KEY;

async function chatOf(friendId: string) {
  const [row] = await testDb().select().from(chats).where(eq(chats.friendId, friendId));
  return row;
}

describe('GET /api/chats', () => {
  it('履歴か chats の行がある友だちを、最後のメッセージが新しい順に返す', async () => {
    const older = await createFriend({ displayName: null });
    const newer = await createFriend();
    await createFriend(); // 履歴なし
    await logMessage({ friendId: older.id, content: '古い', createdAt: '2026-01-01T00:00:00.000+09:00' });
    await logMessage({ friendId: newer.id, direction: 'outgoing', source: 'broadcast', messageType: 'flex', content: '{}', createdAt: '2026-01-02T00:00:00.000+09:00' });
    await logMessage({ friendId: newer.id, direction: 'outgoing', deliveryType: 'test', createdAt: '2026-01-03T00:00:00.000+09:00' });
    const res = await call('GET', '/api/chats', { bearer });
    expect(res.status).toBe(200);
    const data = res.json().data;
    expect(data.map((c: { id: string }) => c.id)).toEqual([newer.id, older.id]);
    expect(data[0]).toMatchObject({
      friendId: newer.id,
      status: 'resolved',
      lastMessageAt: '2026-01-02T00:00:00.000+09:00',
      lastMessageContent: null,
      lastMessageDirection: 'outgoing',
      lastMessageType: 'flex',
    });
    expect(data[1]).toMatchObject({ friendName: '名前なし', lastMessageContent: '古い', lastMessageDirection: 'incoming' });
  });

  it('status で絞り、beforeAt・beforeId で古い方を辿る', async () => {
    const a = await createFriend();
    const b = await createFriend();
    await makeChat({ friendId: a.id, status: 'unread', lastMessageAt: '2026-01-01T00:00:00.000+09:00' });
    await logMessage({ friendId: b.id, createdAt: '2026-01-02T00:00:00.000+09:00' });
    const unread = await call('GET', '/api/chats?status=unread', { bearer });
    expect(unread.json().data.map((c: { id: string }) => c.id)).toEqual([a.id]);
    const next = await call('GET', `/api/chats?beforeAt=${encodeURIComponent('2026-01-02T00:00:00.000+09:00')}&beforeId=${b.id}&limit=1`, { bearer });
    expect(next.json().data.map((c: { id: string }) => c.id)).toEqual([a.id]);
  });

  it('unansweredOnly=true は未返信だけで、auto reply のキーワードに一致した受信を除く', async () => {
    const waiting = await createFriend();
    const keywordOnly = await createFriend();
    await makeAutoReply({ keyword: 'メニュー' });
    await logMessage({ friendId: waiting.id, content: '相談したい', createdAt: jstMinutesAgo(10) });
    await logMessage({ friendId: waiting.id, direction: 'outgoing', source: 'scenario', createdAt: jstMinutesAgo(1) });
    await logMessage({ friendId: keywordOnly.id, content: 'メニュー', createdAt: jstMinutesAgo(5) });
    const res = await call('GET', '/api/chats?unansweredOnly=1', { bearer });
    const data = res.json().data;
    expect(data.map((c: { id: string }) => c.id)).toEqual([waiting.id]);
    expect(data[0]).toMatchObject({ lastMessageContent: '相談したい', lastMessageDirection: 'incoming', lastMessageType: 'text' });
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/chats')).status).toBe(401);
  });
});

describe('POST /api/chats', () => {
  it('1 友だち 1 行。2回目は同じ行を返し、lineAccountId を上書きする', async () => {
    const friend = await createFriend();
    const first = await call('POST', '/api/chats', { bearer, json: { friendId: friend.id } });
    expect(first.status).toBe(201);
    expect(first.json().data).toMatchObject({ friendId: friend.id, status: 'unread' });
    const second = await call('POST', '/api/chats', { bearer, json: { friendId: friend.id, lineAccountId: 'acc-1' } });
    expect(second.json().data.id).toBe(first.json().data.id);
    expect((await chatOf(friend.id))!.lineAccountId).toBe('acc-1');
  });

  it('friendId が無ければ 400、未認証は 401', async () => {
    expect((await call('POST', '/api/chats', { bearer, json: {} })).json()).toEqual({ success: false, error: 'friendId is required' });
    expect((await call('POST', '/api/chats', { json: { friendId: 'x' } })).status).toBe(401);
  });
});

describe('GET・PUT /api/chats/:id', () => {
  it('friend.id で引き、行が無ければ resolved で返す（行は作らない）', async () => {
    const friend = await createFriend();
    const msg = await logMessage({ friendId: friend.id });
    const res = await call('GET', `/api/chats/${friend.id}`, { bearer });
    expect(res.status).toBe(200);
    expect(res.json().data).toMatchObject({
      id: friend.id,
      friendId: friend.id,
      status: 'resolved',
      operatorId: null,
      messages: [{ id: msg.id, direction: 'incoming', messageType: 'text', content: 'hello', createdAt: msg.createdAt }],
    });
    expect(await chatOf(friend.id)).toBeUndefined();
  });

  it('chats.id でも引ける。無ければ 404', async () => {
    const friend = await createFriend();
    const chat = await makeChat({ friendId: friend.id, status: 'in_progress', notes: 'メモ' });
    const res = await call('GET', `/api/chats/${chat.id}`, { bearer });
    expect(res.json().data).toMatchObject({ id: friend.id, status: 'in_progress', notes: 'メモ' });
    const missing = await call('GET', '/api/chats/nope', { bearer });
    expect(missing.status).toBe(404);
    expect(missing.json()).toEqual({ success: false, error: 'Chat not found' });
  });

  it('PUT は行が無ければ最後のメッセージの時刻で resolved の行を作ってから更新する', async () => {
    const friend = await createFriend();
    const operator = await makeOperator();
    await logMessage({ friendId: friend.id, createdAt: '2026-01-05T00:00:00.000+09:00' });
    const res = await call('PUT', `/api/chats/${friend.id}`, { bearer, json: { operatorId: operator.id, notes: '担当' } });
    expect(res.status).toBe(200);
    expect(res.json().data).toEqual({ id: friend.id, friendId: friend.id, operatorId: operator.id, status: 'resolved', notes: '担当' });
    expect((await chatOf(friend.id))!.lastMessageAt).toBe('2026-01-05T00:00:00.000+09:00');
  });

  it('不正な status は 400、無い id は 404、未認証は 401', async () => {
    const friend = await createFriend();
    expect((await call('PUT', `/api/chats/${friend.id}`, { bearer, json: { status: 'done' } })).status).toBe(400);
    expect((await call('PUT', '/api/chats/nope', { bearer, json: {} })).json()).toEqual({ success: false, error: 'Not found' });
    expect((await call('GET', '/api/chats/x')).status).toBe(401);
  });
});

describe('POST /api/chats/:id/loading', () => {
  it('友だちのアカウントのトークンで入力中を出す。秒は 5〜60 に丸める', async () => {
    const account = await createLineAccount();
    const friend = await createFriend({ lineAccountId: account.id });
    const res = await call('POST', `/api/chats/${friend.id}/loading`, { bearer, json: { loadingSeconds: 120 } });
    expect(res.json()).toEqual({ success: true, data: { started: true, loadingSeconds: 60 } });
    const [req] = lineApi.calls('POST', '/v2/bot/chat/loading/start');
    expect(req!.json()).toEqual({ chatId: friend.lineUserId, loadingSeconds: 60 });
    expect(req!.headers.authorization).toBe(`Bearer ${account.channelAccessToken}`);
  });

  it('本文が無くても既定の 5 秒', async () => {
    const friend = await createFriend();
    const res = await call('POST', `/api/chats/${friend.id}/loading`, { bearer });
    expect(res.json().data.loadingSeconds).toBe(5);
  });

  it('割り当てたアカウントが無効なら 500 で止め、LINE を呼ばない', async () => {
    const account = await createLineAccount({ isActive: 0 });
    const friend = await createFriend({ lineAccountId: account.id });
    const res = await call('POST', `/api/chats/${friend.id}/loading`, { bearer });
    expect(res.status).toBe(500);
    expect(res.json()).toEqual({ success: false, error: 'LINE account credentials are unavailable' });
    expect(lineApi.calls()).toHaveLength(0);
  });

  it('LINE の失敗は 500 で LINE の文を返す', async () => {
    const friend = await createFriend();
    lineApi.on('POST', '/v2/bot/chat/loading/start', { status: 400, json: { message: 'bad' } });
    const res = await call('POST', `/api/chats/${friend.id}/loading`, { bearer });
    expect(res.status).toBe(500);
    expect(res.json().error).toContain('LINE API error: 400');
  });

  it('無い id は 404、未認証は 401', async () => {
    expect((await call('POST', '/api/chats/nope/loading', { bearer })).json()).toEqual({ success: false, error: 'Chat not found' });
    expect((await call('POST', '/api/chats/nope/loading')).status).toBe(401);
  });
});

describe('POST /api/chats/:id/send', () => {
  it('push して送った本文を manual で残し、チャットを in_progress にする', async () => {
    const account = await createLineAccount();
    const staff = await createStaff({ role: 'staff' });
    const friend = await createFriend({ lineAccountId: account.id });
    const flex = { type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: '案内' }] } };
    const res = await call('POST', `/api/chats/${friend.id}/send`, {
      bearer: staff.apiKey,
      json: { messageType: 'flex', content: JSON.stringify(flex) },
    });
    expect(res.status).toBe(200);
    const { sent, messageId } = res.json().data;
    expect(sent).toBe(true);
    const [push] = lineApi.calls('POST', '/v2/bot/message/push');
    expect(push!.json().messages[0]).toMatchObject({ type: 'flex', altText: '案内' });
    const [log] = await testDb().select().from(messagesLog).where(eq(messagesLog.id, messageId));
    expect(log).toMatchObject({ source: 'manual', messageType: 'flex', lineAccountId: account.id });
    expect((await chatOf(friend.id))!.status).toBe('in_progress');
  });

  it('不正な型と空の本文は 400、無い id は 404、未認証は 401', async () => {
    const friend = await createFriend();
    expect((await call('POST', `/api/chats/${friend.id}/send`, { bearer, json: { content: 'x', messageType: 'video' } })).json()).toEqual({
      success: false,
      error: 'Unsupported message type',
    });
    expect((await call('POST', `/api/chats/${friend.id}/send`, { bearer, json: { content: '' } })).json()).toEqual({
      success: false,
      error: 'content is required',
    });
    expect((await call('POST', '/api/chats/nope/send', { bearer, json: { content: 'x' } })).status).toBe(404);
    expect((await call('POST', `/api/chats/${friend.id}/send`, { json: { content: 'x' } })).status).toBe(401);
  });

  it('割り当てたアカウントが無効なら送らない（500 Internal server error）', async () => {
    const account = await createLineAccount({ channelAccessToken: ' ' });
    const friend = await createFriend({ lineAccountId: account.id });
    const res = await call('POST', `/api/chats/${friend.id}/send`, { bearer, json: { content: 'x' } });
    expect(res.status).toBe(500);
    expect(res.json()).toEqual({ success: false, error: 'Internal server error' });
    expect(lineApi.calls()).toHaveLength(0);
  });
});
