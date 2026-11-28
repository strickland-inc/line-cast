// /admin/webhooks: 認証と役割（owner・admin だけ）、一覧にシークレットを出さないこと、受信 URL の組み立て、
// 作成・切替・シークレットの設定・削除の動きと誤りの文、画面の主要な表示。
import { incomingWebhooks, outgoingWebhooks } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import { eq } from 'void/db';
import WebhooksPage from '../../../pages/admin/webhooks/index';
import { actions, loader, type Props } from '../../../pages/admin/webhooks/index.server';
import { incomingReceiveUrl, parseEventTypeList } from '../../../src/server/webhooks/admin-views';
import { generateSecret, SECRET_MIN_LENGTH } from '../../../src/ui/automation/secret';
import { testDb } from '../../helpers';
import { callPage, staffWith } from '../analytics/harness';
import { headingOrderOk, headings, ssrPage } from '../analytics/render';

const SAMPLE_VALUE = ['sample', 'value', '0123456789abcdef0123456789'].join('-');

async function seed() {
  await testDb().insert(incomingWebhooks).values([
    { id: 'in-1', name: '予約連携', sourceType: 'reservation', secret: SAMPLE_VALUE, isActive: 1, createdAt: '2026-11-02T10:00:00.000' },
    { id: 'in-2', name: '決済通知', sourceType: 'payment', secret: null, isActive: 0, createdAt: '2026-11-01T10:00:00.000' },
  ]);
  await testDb().insert(outgoingWebhooks).values([
    { id: 'out-1', name: '在庫通知', url: 'https://example.test/hook', eventTypes: '["friend.added","*"]', secret: SAMPLE_VALUE, isActive: 1, createdAt: '2026-11-02T10:00:00.000' },
    { id: 'out-2', name: '古い連携', url: 'http://example.test/old', eventTypes: '[]', secret: null, isActive: 0, createdAt: '2026-11-01T10:00:00.000' },
  ]);
}

/** action を呼び、shared に置かれた結果（一度だけ返すシークレット）も取り出す */
function withShared(action: (c: never) => unknown) {
  return async (c: { get: (key: string) => unknown }) => {
    await action(c as never);
    return c.get('shared');
  };
}

describe('部品の関数', () => {
  it('受信 URL は渡した origin で組む', () => {
    expect(incomingReceiveUrl('https://line-cast.example.test/', 'abc')).toBe('https://line-cast.example.test/api/webhooks/incoming/abc/receive');
  });

  it('イベントタイプはカンマ（全角も可）で分け、空と重複を除く', () => {
    expect(parseEventTypeList(' friend.added, message.received、friend.added,, ')).toEqual(['friend.added', 'message.received']);
    expect(parseEventTypeList('*')).toEqual(['*']);
    expect(parseEventTypeList('  ')).toEqual([]);
  });

  it('自動生成は 24 バイトの乱数の base64url で、32 文字以上', () => {
    const a = generateSecret();
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(a.length).toBeGreaterThanOrEqual(SECRET_MIN_LENGTH);
    expect(generateSecret()).not.toBe(a);
  });
});

describe('loader', () => {
  it('ログインしていなければ /admin/login へ', async () => {
    expect((await callPage(loader, { staff: 'none' })).status).toBe(302);
  });

  it('staff はページを開けない（403）。admin と owner は開ける', async () => {
    await seed();
    expect((await callPage(loader, { staff: await staffWith('staff') })).status).toBe(403);
    expect((await callPage(loader, { staff: await staffWith('admin') })).status).toBe(200);
    expect((await callPage(loader, { staff: await staffWith('owner') })).status).toBe(200);
  });

  it('受信と送信を並べて返し、受信 URL はリクエストの origin、シークレットは設定済みかだけ', async () => {
    await seed();
    const res = await callPage<Props>(loader, { path: '/admin/webhooks' });
    expect(res.props.incoming.map((w) => w.id)).toEqual(['in-1', 'in-2']);
    expect(res.props.incoming[0]!.receiveUrl).toBe('https://linecast.test/api/webhooks/incoming/in-1/receive');
    expect(res.props.incoming.map((w) => w.hasSecret)).toEqual([true, false]);
    expect(res.props.outgoing.map((w) => [w.id, w.urlIsHttps, w.hasSecret])).toEqual([
      ['out-1', true, true],
      ['out-2', false, false],
    ]);
    expect(res.props.outgoing[0]!.eventTypes).toEqual(['friend.added', '*']);
    expect(JSON.stringify(res.props)).not.toContain(SAMPLE_VALUE);
    expect(res.props.tab).toBe('incoming');
  });

  it('?tab=outgoing で送信のタブ', async () => {
    expect((await callPage<Props>(loader, { path: '/admin/webhooks?tab=outgoing' })).props.tab).toBe('outgoing');
  });
});

describe('作成', () => {
  it('staff は 403、未ログインは 303', async () => {
    const json = { kind: 'incoming', name: 'x', secret: SAMPLE_VALUE };
    expect((await callPage(actions.create, { method: 'POST', staff: await staffWith('staff'), json })).status).toBe(403);
    expect((await callPage(actions.create, { method: 'POST', staff: 'none', json })).status).toBe(303);
  });

  it('受信を作ると、シークレットと受信 URL をこの応答でだけ返す。ソースタイプが空なら custom', async () => {
    const res = await callPage<Record<string, any>>(withShared(actions.create), {
      method: 'POST',
      path: '/admin/webhooks?create',
      json: { kind: 'incoming', name: '新しい受信', sourceType: '', secret: SAMPLE_VALUE },
    });
    const issued = res.props.settingsResult;
    expect(issued).toMatchObject({ kind: 'webhookSecret', webhookKind: 'incoming', name: '新しい受信', secret: SAMPLE_VALUE });
    const [row] = await testDb().select().from(incomingWebhooks);
    expect(row).toMatchObject({ name: '新しい受信', sourceType: 'custom', secret: SAMPLE_VALUE, isActive: 1 });
    expect(issued.receiveUrl).toBe(`https://linecast.test/api/webhooks/incoming/${row!.id}/receive`);
  });

  it('送信を作ると、イベントタイプを配列にして保存する', async () => {
    const res = await callPage(actions.create, {
      method: 'POST',
      json: { kind: 'outgoing', name: '通知先', url: 'https://example.test/hook', eventTypes: 'friend.added, message.received', secret: SAMPLE_VALUE },
    });
    expect(res.ok).toBe(true);
    const [row] = await testDb().select().from(outgoingWebhooks);
    expect(JSON.parse(row!.eventTypes)).toEqual(['friend.added', 'message.received']);
  });

  it('誤りは欄ごとの日本語の文', async () => {
    const empty = await callPage(actions.create, { method: 'POST', json: { kind: 'incoming', name: '', secret: 'short' } });
    expect(empty.errors.name).toBe('名前を入力してください');
    expect(empty.errors.secret).toContain('32文字以上');
    const space = await callPage(actions.create, { method: 'POST', json: { kind: 'incoming', name: 'x', secret: `${SAMPLE_VALUE} ` } });
    expect(space.errors.secret).toContain('前後に空白');
    const out = await callPage(actions.create, { method: 'POST', json: { kind: 'outgoing', name: 'x', url: 'http://example.test', eventTypes: ' , ', secret: SAMPLE_VALUE } });
    expect(out.errors.url).toContain('https://');
    expect(out.errors.eventTypes).toContain('イベントタイプ');
    expect(await testDb().select().from(outgoingWebhooks)).toHaveLength(0);
  });
});

describe('切替・シークレット・削除', () => {
  it('シークレット未設定の行は有効にできない。設定すれば有効にできる', async () => {
    await seed();
    const blocked = await callPage(actions.setActive, { method: 'POST', json: { kind: 'incoming', id: 'in-2', isActive: true } });
    expect(blocked.status).toBe(400);
    expect(blocked.message).toContain('シークレットが未設定');
    const set = await callPage<Record<string, any>>(withShared(actions.setSecret), {
      method: 'POST',
      json: { kind: 'incoming', id: 'in-2', secret: SAMPLE_VALUE, activate: true },
    });
    expect(set.props.settingsResult).toMatchObject({ kind: 'webhookSecret', name: '決済通知', secret: SAMPLE_VALUE });
    const [row] = await testDb().select().from(incomingWebhooks).where(eq(incomingWebhooks.id, 'in-2'));
    expect(row).toMatchObject({ secret: SAMPLE_VALUE, isActive: 1 });
  });

  it('URL が https でない送信は、シークレットを設定しても有効にできない', async () => {
    await seed();
    const res = await callPage(actions.setSecret, { method: 'POST', json: { kind: 'outgoing', id: 'out-2', secret: SAMPLE_VALUE, activate: true } });
    expect(res.status).toBe(400);
    expect(res.message).toContain('https://');
    const [row] = await testDb().select().from(outgoingWebhooks).where(eq(outgoingWebhooks.id, 'out-2'));
    expect(row!.isActive).toBe(0);
  });

  it('有効と無効を切り替える。更新では activate を付けなければ状態を変えない', async () => {
    await seed();
    expect((await callPage(actions.setActive, { method: 'POST', json: { kind: 'outgoing', id: 'out-1', isActive: false } })).ok).toBe(true);
    expect((await testDb().select().from(outgoingWebhooks).where(eq(outgoingWebhooks.id, 'out-1')))[0]!.isActive).toBe(0);
    await callPage(actions.setSecret, { method: 'POST', json: { kind: 'outgoing', id: 'out-1', secret: `${SAMPLE_VALUE}-new` } });
    const [row] = await testDb().select().from(outgoingWebhooks).where(eq(outgoingWebhooks.id, 'out-1'));
    expect(row).toMatchObject({ secret: `${SAMPLE_VALUE}-new`, isActive: 0 });
  });

  it('無い id は 404 で日本語の文。短いシークレットは欄の誤り', async () => {
    const missing = await callPage(actions.setActive, { method: 'POST', json: { kind: 'incoming', id: 'nope', isActive: false } });
    expect(missing.status).toBe(404);
    expect(missing.message).toContain('見つかりません');
    const short = await callPage(actions.setSecret, { method: 'POST', json: { kind: 'incoming', id: 'in-1', secret: 'short' } });
    expect(short.errors.secret).toContain('32文字以上');
  });

  it('staff は切替・設定・削除とも 403。削除は owner と admin が行える', async () => {
    await seed();
    const staff = await staffWith('staff');
    for (const [name, json] of [
      ['setActive', { kind: 'incoming', id: 'in-1', isActive: false }],
      ['setSecret', { kind: 'incoming', id: 'in-1', secret: SAMPLE_VALUE }],
      ['delete', { kind: 'incoming', id: 'in-1' }],
    ] as const) {
      expect((await callPage(actions[name], { method: 'POST', staff, json })).status).toBe(403);
    }
    expect((await callPage(actions.delete, { method: 'POST', staff: await staffWith('admin'), json: { kind: 'incoming', id: 'in-1' } })).ok).toBe(true);
    expect((await callPage(actions.delete, { method: 'POST', json: { kind: 'outgoing', id: 'out-1' } })).ok).toBe(true);
    expect(await testDb().select().from(incomingWebhooks).where(eq(incomingWebhooks.id, 'in-1'))).toHaveLength(0);
    expect(await testDb().select().from(outgoingWebhooks).where(eq(outgoingWebhooks.id, 'out-1'))).toHaveLength(0);
  });
});

describe('画面', () => {
  const props: Props = {
    incoming: [
      { id: 'in-1', name: '予約連携', sourceType: 'reservation', hasSecret: true, isActive: true, createdAt: '2026-11-02T10:00:00.000', receiveUrl: 'https://linecast.test/api/webhooks/incoming/in-1/receive' },
      { id: 'in-2', name: '決済通知', sourceType: 'payment', hasSecret: false, isActive: false, createdAt: '2026-11-01T10:00:00.000', receiveUrl: 'https://linecast.test/api/webhooks/incoming/in-2/receive' },
    ],
    outgoing: [
      { id: 'out-1', name: '在庫通知', url: 'https://example.test/hook', urlIsHttps: true, eventTypes: ['friend.added', '*'], hasSecret: true, isActive: true, createdAt: '2026-11-02T10:00:00.000' },
      { id: 'out-2', name: '古い連携', url: 'http://example.test/old', urlIsHttps: false, eventTypes: [], hasSecret: false, isActive: false, createdAt: '2026-11-01T10:00:00.000' },
    ],
    loadFailed: false,
    tab: 'incoming',
  };

  it('h1 は1つ、タブに件数、受信 URL とシークレットの状態を文字で出す', () => {
    const { root } = ssrPage(<WebhooksPage {...props} />, { path: '/admin/webhooks' });
    const h = headings(root);
    expect(h.h1).toEqual(['Webhook']);
    expect(headingOrderOk(h.levels)).toBe(true);
    const tabs = [...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
    expect(tabs).toEqual(['受信2', '送信2']);
    const text = root.textContent ?? '';
    expect(text).toContain('https://linecast.test/api/webhooks/incoming/in-1/receive');
    expect(text).toContain('設定済み');
    expect(text).toContain('未設定');
    expect(text).not.toContain(SAMPLE_VALUE);
  });

  it('シークレット未設定の行と、https でない URL の行は有効にできない（理由を文で出す）', () => {
    const { root } = ssrPage(<WebhooksPage {...props} />, { path: '/admin/webhooks' });
    const switches = [...root.querySelectorAll<HTMLButtonElement>('button[role="switch"]')];
    expect(switches.map((s) => s.disabled)).toEqual([false, true, false, true]);
    const text = root.textContent ?? '';
    expect(text).toContain('シークレットを設定すると有効にできます');
    expect(text).toContain('https://の完全なURLに作り直してください');
  });

  it('空と失敗', () => {
    const empty = ssrPage(<WebhooksPage {...props} incoming={[]} outgoing={[]} />).root.textContent ?? '';
    expect(empty).toContain('受信Webhookがありません');
    expect(empty).toContain('送信Webhookがありません');
    const failed = ssrPage(<WebhooksPage {...props} incoming={[]} outgoing={[]} loadFailed />).root;
    expect(failed.querySelector('[role="alert"]')!.textContent).toContain('読み込めませんでした');
  });
});
