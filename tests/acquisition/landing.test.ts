// 着地ページ（/r/:ref、/r/:ref/help、/o）、/api/qr、LIFF の画面のパスの OGP（middleware/06.og-preview.ts）。
import { affiliateLinks, affiliates, entryRoutes, events, forms, poolAccounts, trafficPools } from '@schema';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import { call, createLineAccount, lineApi, testDb } from '../helpers';
import { encodeQrText } from '../../src/server/qr';
import { decodeOAuthState, emptyOAuthState, encodeOAuthState } from '../../src/server/liff';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/120';
const BOT = 'facebookexternalhit/1.1';
const now = '2026-11-26T10:00:00.000+09:00';

function hrefOf(html: string): string {
  return html.match(/<a href="([^"]+)" class="btn"/)![1]!.replaceAll('&amp;', '&');
}

describe('GET /r/:ref', () => {
  it('iPhone には LIFF へのボタンと長押しの案内、決めた URL を help に渡す', async () => {
    const res = await call('GET', '/r/spring?form=F1&page=event&id=E1&gclid=G&pool=main', { headers: { 'user-agent': IPHONE } });
    expect(res.status).toBe(200);
    const href = hrefOf(res.text);
    expect(href).toBe('https://liff.line.me/0000000000-test?liffId=0000000000-test&ref=spring&form=F1&page=event&id=E1&gclid=G');
    expect(res.text).toContain('長押し');
    expect(res.text).toContain(`/r/spring/help?t=${encodeURIComponent(href)}`.replaceAll('&', '&amp;'));
  });

  it('page は許可したものだけ通す', async () => {
    const res = await call('GET', '/r/spring?page=book', { headers: { 'user-agent': IPHONE } });
    expect(hrefOf(res.text)).not.toContain('page=book');
  });

  it('Android は intent:// で LINE のアプリへ', async () => {
    const res = await call('GET', '/r/spring', { headers: { 'user-agent': ANDROID } });
    const href = hrefOf(res.text);
    expect(href.startsWith('intent://liff.line.me/0000000000-test?')).toBe(true);
    expect(href).toContain('package=jp.naver.line.android');
  });

  it('PC には Worker の中で作る QR', async () => {
    const res = await call('GET', '/r/spring', { headers: { 'user-agent': DESKTOP } });
    expect(res.text).toContain('/api/qr?size=240x240&amp;data=');
  });

  it('アフィリエイトのリンクはクリックを数え、そのアカウントの LIFF へ', async () => {
    const account = await createLineAccount({ liffId: '7000000001-aff' });
    await testDb().insert(affiliates).values({ id: 'af', name: 'A', code: 'AFCODE' });
    await testDb().insert(affiliateLinks).values({ id: 'al', affiliateId: 'af', refCode: 'affref', lineAccountId: account.id, createdAt: now });
    const res = await call('GET', '/r/affref', { headers: { 'user-agent': IPHONE } });
    expect(hrefOf(res.text).startsWith('https://liff.line.me/7000000001-aff?')).toBe(true);
    const [link] = await testDb().select().from(affiliateLinks).where(eq(affiliateLinks.id, 'al'));
    expect(link?.clickCount).toBe(1);
  });

  it('流入経路のプールのアカウントへ振り分ける', async () => {
    const account = await createLineAccount({ liffId: '7000000002-pool' });
    await testDb().insert(trafficPools).values({ id: 'pp', slug: 'pp', name: 'pp', activeAccountId: account.id, isActive: 1, createdAt: now, updatedAt: now });
    await testDb().insert(poolAccounts).values({ id: 'ppa', poolId: 'pp', lineAccountId: account.id });
    await testDb().insert(entryRoutes).values({ id: 'er', refCode: 'pooled', name: 'P', poolId: 'pp' });
    const res = await call('GET', '/r/pooled', { headers: { 'user-agent': IPHONE } });
    expect(hrefOf(res.text).startsWith('https://liff.line.me/7000000002-pool?')).toBe(true);
  });

  it('LIFF が決まらなければ 503', async () => {
    const { setEnv } = await import('../helpers');
    setEnv({ LIFF_URL: '' });
    const res = await call('GET', '/r/spring', { headers: { 'user-agent': IPHONE } });
    expect(res.status).toBe(503);
  });
});

describe('GET /r/:ref/help', () => {
  it('t が liff.line.me なら、その URL を出す', async () => {
    const t = 'https://liff.line.me/0000000000-test?ref=a';
    const res = await call('GET', `/r/a/help?t=${encodeURIComponent(t)}`, { headers: { 'user-agent': IPHONE } });
    expect(res.text).toContain('https://liff.line.me/0000000000-test?ref=a');
    expect(res.text).toContain('Safari');
  });

  it('t が他のホストなら使わず、/r/:ref へ戻す URL を出す', async () => {
    const res = await call('GET', `/r/a/help?t=${encodeURIComponent('https://evil.test/x')}&form=F`);
    expect(res.text).not.toContain('evil.test');
    expect(res.text).toContain('https://linecast.test/r/a?form=F');
  });
});

describe('GET /o', () => {
  it('liffId が不正なら 400 のテキスト', async () => {
    const res = await call('GET', '/o?liffId=../x');
    expect(res.status).toBe(400);
    expect(res.text).toBe('Invalid liffId');
  });

  it('スマートフォンには LINE で開くボタン', async () => {
    const res = await call('GET', '/o?liffId=123-abc&page=webinar&slug=s1', { headers: { 'user-agent': IPHONE } });
    expect(hrefOf(res.text)).toBe('https://liff.line.me/123-abc?liffId=123-abc&page=webinar&slug=s1');
  });

  it('リンクプレビューのボットには OGP（アカウントの既定）', async () => {
    await createLineAccount({ liffId: '123-abc', name: 'Shop', ogSiteName: 'Shop Site', ogDefaultDescription: 'desc', ogDefaultImageUrl: '/images/og.png' });
    const res = await call('GET', '/o?liffId=123-abc', { headers: { 'user-agent': BOT } });
    expect(res.text).toContain('<meta property="og:site_name" content="Shop Site">');
    expect(res.text).toContain('<meta property="og:image" content="https://linecast.test/images/og.png">');
  });
});

describe('LIFF の画面のパスの OGP', () => {
  it('?page=form&id= ならフォームの OGP', async () => {
    await testDb().insert(forms).values({ id: 'form1', name: 'アンケート', ogTitle: 'OG タイトル' });
    const res = await call('GET', '/?page=form&id=form1', { headers: { 'user-agent': 'Twitterbot/1.0' } });
    expect(res.status).toBe(200);
    expect(res.text).toContain('<meta property="og:title" content="OG タイトル">');
  });

  it('liffId が別のアカウントなら、そのアカウントのイベントを見せない', async () => {
    const a = await createLineAccount({ liffId: '900-a', name: 'A' });
    const b = await createLineAccount({ liffId: '900-b', name: 'B' });
    await testDb().insert(events).values({ id: 'ev', lineAccountId: a.id, name: 'Secret Event', isPublished: 1 });
    const other = await call('GET', '/events/ev?liffId=900-b', { headers: { 'user-agent': BOT } });
    expect(other.text).not.toContain('Secret Event');
    expect(other.text).toContain('content="B"');
    const own = await call('GET', '/events/ev?liffId=900-a', { headers: { 'user-agent': BOT } });
    expect(own.text).toContain('Secret Event');
    expect(b.id).toBeTruthy();
  });

  it('ボットでなければ素通しする。/api と拡張子つきも素通し', async () => {
    const human = await call('GET', '/?page=form&id=form1', { headers: { 'user-agent': DESKTOP } });
    expect(human.text).not.toContain('og:title');
    const api = await call('GET', '/api/nothing', { headers: { 'user-agent': BOT } });
    expect(api.text).not.toContain('og:title');
    const asset = await call('GET', '/favicon.png', { headers: { 'user-agent': BOT } });
    expect(asset.text).not.toContain('og:title');
  });
});

/** PNG を読み、白黒の画素の行を返す（8 ビットのグレースケール、フィルタなしだけ） */
async function decodePng(bytes: Uint8Array): Promise<{ width: number; rows: Uint8Array[] }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  while (pos < bytes.length) {
    const len = view.getUint32(pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = new DataView(data.buffer, data.byteOffset).getUint32(0);
      height = new DataView(data.buffer, data.byteOffset).getUint32(4);
      expect(data[8]).toBe(8);
      expect(data[9]).toBe(0);
    }
    if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const stream = new Blob(idat as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const rows: Uint8Array[] = [];
  for (let y = 0; y < height; y++) {
    expect(raw[y * (width + 1)]).toBe(0);
    rows.push(raw.subarray(y * (width + 1) + 1, (y + 1) * (width + 1)));
  }
  return { width, rows };
}

describe('GET /api/qr', () => {
  it('Worker の中で PNG を作る。外のホストへは出ない。画素は QR の行列と一致する', async () => {
    const data = 'https://liff.line.me/0000000000-test?liffId=0000000000-test&ref=spring';
    const res = await call('GET', `/api/qr?size=240x240&data=${encodeURIComponent(data)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
    expect(lineApi.requests).toHaveLength(0);

    const png = await decodePng(new Uint8Array(await res.raw.arrayBuffer()));
    expect(png.width).toBe(240);
    const qr = encodeQrText(data, { ecl: 'M' });
    const scale = Math.floor(240 / (qr.size + 8));
    const offset = Math.floor((240 - qr.size * scale) / 2);
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        const pixel = png.rows[offset + y * scale + Math.floor(scale / 2)]![offset + x * scale + Math.floor(scale / 2)];
        expect(pixel === 0).toBe(qr.modules[y]![x]);
      }
    }
    // 余白（quiet zone）は白
    expect(png.rows[0]!.every((p) => p === 255)).toBe(true);
  });

  it('data が無ければ 400 のテキスト', async () => {
    const res = await call('GET', '/api/qr');
    expect(res.status).toBe(400);
    expect(res.text).toBe('Missing data param');
  });

  it('入りきらない長さは 400', async () => {
    const res = await call('GET', `/api/qr?data=${'x'.repeat(3000)}`);
    expect(res.status).toBe(400);
    expect(res.text).toBe('Data too long');
  });
});

describe('OAuth の state', () => {
  it('署名と期限を確かめ、書き換えを拒む', async () => {
    const state = { ...emptyOAuthState(), ref: '夏キャンペーン', uid: 'u1' };
    const encoded = await encodeOAuthState(state);
    expect(await decodeOAuthState(encoded)).toEqual(state);
    const [payload, sig] = encoded.split('.');
    const tampered = `${btoa(JSON.stringify({ ...state, ref: 'x', uid: 'u2', exp: 9e9 })).replace(/=+$/, '')}.${sig}`;
    expect(await decodeOAuthState(tampered)).toBeNull();
    expect(await decodeOAuthState(payload)).toBeNull();
    expect(await decodeOAuthState(encoded, Math.floor(Date.now() / 1000) + 3600)).toBeNull();
  });
});
