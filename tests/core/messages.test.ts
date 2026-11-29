import { accountSettings, trackedLinks } from '@schema';
import { describe, expect, it } from 'vite-plus/test';
import {
  addMessageVariation,
  appendFriendToTrackedLinks,
  assertNoUnresolvedBroadcastVariables,
  autoTrackContent,
  buildIntroMessage,
  buildMessage,
  calculateStaggerDelay,
  cleanEmptyNodes,
  createBroadcastRetryKey,
  decorateForFriendPush,
  expandVariables,
  extractFlexAltText,
  getOrCreateAutoTrackedLink,
  getUnsupportedBroadcastVariables,
  hasRecipientVariables,
  jitterDeliveryTime,
  renderBroadcastMessageContent,
  resolveStepContent,
  resolveTemplateContent,
  resolveTrackedLinkBaseUrl,
  scenarioStepRetryKey,
  signTrackedLinkFriend,
  varyBatchMessages,
  verifyTrackedLinkFriend,
} from '../../src/server/messages';
import { createLineAccount, testDb } from '../helpers';
import { FAKE_ENV_KEY } from '../helpers/env';
import { createTemplate } from './fixtures';

const friend = { id: 'f-1', displayName: '山田', userId: 'u-1', refCode: 'ref-a', metadata: { plan: 'gold', hobbies: ['a', 'b'] } };

describe('expandVariables', () => {
  it('名前・uid・friend_id・ref・metadata を入れる', () => {
    const out = expandVariables('{{name}}/{{uid}}/{{friend_id}}/{{ref}}/{{metadata.plan}}/{{metadata.hobbies}}/{{metadata.none}}', friend);
    expect(out).toBe('山田/u-1/f-1/ref-a/gold/a, b/');
  });

  it('{{#if_ref}} は ref があるときだけ残す', () => {
    expect(expandVariables('a{{#if_ref}}[{{ref}}]{{/if_ref}}b', friend)).toBe('a[ref-a]b');
    expect(expandVariables('a{{#if_ref}}[x]{{/if_ref}}b', { ...friend, refCode: null })).toBe('ab');
  });

  it('{{#if_metadata.KEY}} は値があるときだけ残し、flex では壊れたカンマを直す', () => {
    const flex = '[1,{{#if_metadata.none}}{"x":1}{{/if_metadata.none}},2]';
    expect(expandVariables(flex, friend, { messageType: 'flex' })).toBe('[1,2]');
    // text では本文のカンマを書き換えない
    expect(expandVariables('a,,b{{#if_metadata.plan}}!{{/if_metadata.plan}}', friend, { messageType: 'text' })).toBe('a,,b!');
  });

  it('{{form_url:}} は LIFF ID があるときだけ、{{auth_url:}} は workerUrl があるときだけ置換する', () => {
    const body = '{{form_url: form-1 }} {{auth_url:123}}';
    expect(expandVariables(body, friend)).toBe(body);
    expect(expandVariables(body, friend, { liffId: 'L-1', workerUrl: 'https://w.test' })).toBe(
      'https://liff.line.me/L-1?page=form&id=form-1 https://w.test/auth/line?account=123&ref=cross-link&uid=u-1',
    );
  });

  it('flex では値を JSON の文字列としてエスケープし、置換の記号 $& を文字のまま入れる（直したもの）', () => {
    const tricky = { ...friend, displayName: '"A"\\\n$&' };
    const flex = JSON.stringify({ type: 'bubble', body: { type: 'box', layout: 'vertical', contents: [{ type: 'text', text: 'こんにちは{{name}}' }] } });
    const out = expandVariables(flex, tricky, { messageType: 'flex' });
    const parsed = JSON.parse(out) as { body: { contents: Array<{ text: string }> } };
    expect(parsed.body.contents[0]!.text).toBe('こんにちは"A"\\\n$&');
    expect(expandVariables('{{name}}', tricky, { messageType: 'text' })).toBe('"A"\\\n$&');
  });

  it('{{liff_id}} など対応しない変数は残す', () => {
    expect(expandVariables('{{liff_id}} {{unknown}}', friend)).toBe('{{liff_id}} {{unknown}}');
  });
});

describe('buildMessage', () => {
  it('text・image・flex・carousel を作る。読めない JSON は text に落とす', () => {
    expect(buildMessage('text', 'hi')).toEqual({ type: 'text', text: 'hi' });
    expect(buildMessage('image', '{"originalContentUrl":"https://o","previewImageUrl":"https://p"}')).toEqual({
      type: 'image',
      originalContentUrl: 'https://o',
      previewImageUrl: 'https://p',
    });
    expect(buildMessage('image', 'not json')).toEqual({ type: 'text', text: 'not json' });
    const flex = buildMessage('flex', JSON.stringify({ type: 'bubble', body: { type: 'box', contents: [{ type: 'text', text: '通知の文' }] } }));
    expect(flex).toMatchObject({ type: 'flex', altText: '通知の文' });
    const carousel = buildMessage('carousel', JSON.stringify({ type: 'carousel', contents: [] }), 'alt');
    expect(carousel).toEqual({ type: 'flex', altText: 'alt', contents: { type: 'carousel', contents: [] } });
    expect(buildMessage('flex', '{broken')).toEqual({ type: 'text', text: '{broken' });
  });

  it('cleanEmptyNodes は空の text と、値が空の「ラベルと値」の箱を消す', () => {
    const tree = {
      type: 'bubble',
      body: {
        type: 'box',
        contents: [
          { type: 'text', text: ' ' },
          { type: 'box', contents: [{ type: 'text', text: '名前' }, { type: 'text', text: '' }] },
          { type: 'text', text: '残る' },
        ],
      },
    };
    cleanEmptyNodes(tree);
    expect(tree.body.contents).toEqual([{ type: 'text', text: '残る' }]);
    expect(extractFlexAltText({ type: 'bubble' })).toBe('お知らせ');
  });
});

describe('一斉配信の変数', () => {
  it('対応は {{name}} と {{liff_id}} だけ。flex は JSON を壊さずに入れる', () => {
    expect(getUnsupportedBroadcastVariables('{{name}} {{ liff_id }} {{uid}}')).toEqual(['uid']);
    expect(hasRecipientVariables('こんにちは {{ name }}')).toBe(true);
    const flex = JSON.stringify({ type: 'bubble', text: '{{name}} {{liff_id}}' });
    expect(JSON.parse(renderBroadcastMessageContent('flex', flex, { displayName: 'a"b', liffId: 'L' })).text).toBe('a"b L');
    expect(() => assertNoUnresolvedBroadcastVariables('x {{name}}')).toThrow('Unresolved broadcast variables: {{name}}');
  });
});

describe('揺らぎ', () => {
  it('不可視文字はバッチの番号で決まり、2バッチ以上の text にだけ入る', () => {
    expect(addMessageVariation('abcdef', 0)).toBe('abc​def');
    expect(addMessageVariation('abcdef', 1)).toBe('abcd‌ef');
    expect(addMessageVariation('', 3)).toBe('');
    const messages = [{ type: 'text' as const, text: 'hello' }, { type: 'image' as const, originalContentUrl: 'o', previewImageUrl: 'p' }];
    expect(varyBatchMessages(messages, 2, 1)).toBe(messages);
    const varied = varyBatchMessages(messages, 2, 3);
    expect(varied[0]).toEqual({ type: 'text', text: 'hello'.slice(0, (2 * 7 + 3) % 5) + '‍' + 'hello'.slice((2 * 7 + 3) % 5) });
    expect(varied[1]).toBe(messages[1]);
  });

  it('バッチの間の待ちと、シナリオの時刻の揺らぎ', () => {
    expect(calculateStaggerDelay(50, 1, () => 0)).toBe(100);
    expect(calculateStaggerDelay(50, 1, () => 0.999)).toBe(499);
    // 2500 人 = 5 バッチ → 20000/4 = 5000ms、揺らぎは最大 500ms
    expect(calculateStaggerDelay(2500, 1, () => 0)).toBe(5000);
    const base = new Date('2026-01-01T00:00:00Z');
    expect(jitterDeliveryTime(base, () => 0).getTime() - base.getTime()).toBe(-5 * 60_000);
    expect(jitterDeliveryTime(base, () => 0.99).getTime() - base.getTime()).toBe(4 * 60_000);
  });
});

describe('retry key', () => {
  it('一斉配信の key は、同じ部品なら同じ UUID', async () => {
    const a = await createBroadcastRetryKey('b-1', 'queued-multicast', 'f1,f2', 'body');
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await createBroadcastRetryKey('b-1', 'queued-multicast', 'f1,f2', 'body')).toBe(a);
    expect(await createBroadcastRetryKey('b-1', 'queued-multicast', 'f1,f2', 'body2')).not.toBe(a);
  });

  it('シナリオの key は登録・ステップ・予定時刻で決まる', async () => {
    const k = { friendScenarioId: 'fs', stepId: 's', scheduledAt: '2026-01-01T00:00:00.000+09:00' };
    expect(await scenarioStepRetryKey(k)).toBe(await scenarioStepRetryKey({ ...k }));
    expect(await scenarioStepRetryKey({ ...k, scheduledAt: '2026-01-02T00:00:00.000+09:00' })).not.toBe(await scenarioStepRetryKey(k));
  });
});

describe('テンプレート', () => {
  it('ステップの template_id は templates の内容を使い、carousel は flex にする。消えていればステップの値', async () => {
    const tpl = await createTemplate({ messageType: 'carousel', messageContent: '{"type":"carousel","contents":[]}' });
    expect(await resolveStepContent({ templateId: tpl.id, messageType: 'text', messageContent: 'step' })).toEqual({
      messageType: 'flex',
      messageContent: '{"type":"carousel","contents":[]}',
      templateIdAtSend: tpl.id,
    });
    expect(await resolveStepContent({ templateId: 'missing', messageType: 'text', messageContent: 'step' })).toEqual({
      messageType: 'text',
      messageContent: 'step',
      templateIdAtSend: null,
    });
    expect((await resolveTemplateContent(null, { messageType: 'text', content: 'inline' })).messageContent).toBe('inline');
  });

  it('intro は {formUrl} を入れ、テンプレートが使えなければ既定の Flex', () => {
    const base = { id: 't', name: 'intro', createdAt: '', updatedAt: '' };
    expect(buildIntroMessage({ ...base, messageType: 'text', messageContent: '開く {formUrl}' }, 'https://f')).toEqual({ type: 'text', text: '開く https://f' });
    expect(buildIntroMessage({ ...base, messageType: 'text', messageContent: 'no placeholder' }, 'https://f')).toMatchObject({ type: 'flex', altText: '🎁 特典を受け取る' });
    expect(buildIntroMessage(null, 'https://f')).toMatchObject({ type: 'flex' });
  });
});

describe('計測リンク', () => {
  it('text の URL を /t/ に包み、(URL, アカウント) ごとに1行を使い回す。アプリのドメインは包まない', async () => {
    const account = await createLineAccount();
    const content = 'みて https://example.com/page。 と https://youtu.be/x と https://liff.line.me/abc';
    const first = await autoTrackContent('text', content, 'https://w.test', { lineAccountId: account.id });
    const second = await autoTrackContent('text', content, 'https://w.test', { lineAccountId: account.id });
    expect(second).toEqual(first);
    const links = await testDb().select().from(trackedLinks);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ originalUrl: 'https://example.com/page', lineAccountId: account.id, dedupKey: `${account.id}|https://example.com/page` });
    expect(first.content).toBe(
      `みて https://w.test/t/${links[0]!.shortCode}。 と https://youtu.be/x?openExternalBrowser=1 と https://liff.line.me/abc`,
    );
  });

  it('flex は uri の action だけを包み、画像の url は変えない', async () => {
    const flex = JSON.stringify({
      type: 'bubble',
      hero: { type: 'image', url: 'https://img.test/a.png' },
      footer: { type: 'box', contents: [{ type: 'button', action: { type: 'uri', uri: 'https://example.com/b' } }] },
    });
    const out = JSON.parse((await autoTrackContent('flex', flex, 'https://w.test')).content);
    expect(out.hero.url).toBe('https://img.test/a.png');
    expect(out.footer.contents[0].action.uri).toMatch(/^https:\/\/w\.test\/t\/[A-Za-z0-9]{7}$/);
  });

  it('無効にされた自動のリンクは有効に戻して使う。土台の URL は設定があればそれ', async () => {
    const link = await getOrCreateAutoTrackedLink({ originalUrl: 'https://x.test', lineAccountId: null });
    await testDb().update(trackedLinks).set({ isActive: 0 });
    expect((await getOrCreateAutoTrackedLink({ originalUrl: 'https://x.test', lineAccountId: null })).id).toBe(link.id);
    expect((await testDb().select().from(trackedLinks))[0]!.isActive).toBe(1);
    expect(await resolveTrackedLinkBaseUrl('https://w.test/')).toBe('https://w.test');
    await testDb().insert(accountSettings).values({ id: 's', lineAccountId: '__global__', key: 'tracked_link_base_url', value: JSON.stringify('https://go.test') });
    expect(await resolveTrackedLinkBaseUrl('https://w.test')).toBe('https://go.test');
  });

  it('1人宛ての /t/ には f と署名 fs を付け、署名は確かめられる（直したもの）', async () => {
    const out = await appendFriendToTrackedLinks(
      '見て https://w.test/t/Abc1234。次 https://w.test/t/Xyz9876?utm=1 ほか https://other.test/t/x',
      'https://w.test',
      'friend-1',
    );
    const sig = await signTrackedLinkFriend('Abc1234', 'friend-1');
    const sig2 = await signTrackedLinkFriend('Xyz9876', 'friend-1');
    expect(out).toBe(
      `見て https://w.test/t/Abc1234?f=friend-1&fs=${sig}。次 https://w.test/t/Xyz9876?utm=1&f=friend-1&fs=${sig2} ほか https://other.test/t/x`,
    );
    expect(await verifyTrackedLinkFriend('Abc1234', 'friend-1', sig)).toBe(true);
    expect(await verifyTrackedLinkFriend('Abc1234', 'friend-2', sig)).toBe(false);
    expect(await verifyTrackedLinkFriend('Abc1234', 'friend-1', null)).toBe(false);
    // リンクの code を署名に含めるので、転送された本文の f＋fs を別のリンクに使い回せない
    expect(await verifyTrackedLinkFriend('Xyz9876', 'friend-1', sig)).toBe(false);
  });

  it('fs は決まった作り方の値になり、版を替える前に配った URL が通る', async () => {
    // 作り方: HMAC-SHA256(API_KEY, "line-cast:tracked-link-friend:v1\n<code>\n<friendId>") の先頭 16 バイトを base64url
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(FAKE_ENV_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('line-cast:tracked-link-friend:v1\nAbc1234\nfriend-1'))).slice(0, 16);
    const legacy = btoa(String.fromCharCode(...mac)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(await signTrackedLinkFriend('Abc1234', 'friend-1')).toBe(legacy);
    expect(await verifyTrackedLinkFriend('Abc1234', 'friend-1', legacy)).toBe(true);
  });

  it('decorateForFriendPush は {{liff_id}} をアカウントの LIFF にし、workerUrl が無ければ包まない', async () => {
    const account = await createLineAccount({ liffId: 'L-9' });
    const out = await decorateForFriendPush('text', 'https://liff.line.me/{{liff_id}} https://example.com', undefined, {
      lineAccountId: account.id,
      friendId: 'f',
    });
    expect(out.content).toBe('https://liff.line.me/L-9 https://example.com');
  });
});
