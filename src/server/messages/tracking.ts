// 本文の URL を計測リンク（`/t/<code>`）に包む。
//
// 1人宛ての本文に入れる友だちの印は `f=<friendId>` に加えて署名 `fs=<HMAC>` を付ける。
// `/t` は verifyTrackedLinkFriend() が通ったときだけ友だちを特定する。署名の無い URL は、LINE の外では記録と転送だけ、LINE の中では LIFF で確かめる。
import { accountSettings, lineAccounts, trackedLinks } from '@schema';
import { and, db, eq } from 'void/db';
import { env } from 'void/env';
import { jstNow } from '../time';
import { renderBroadcastMessageContent } from './render';

/** アプリで開くドメイン。LINE の中ではなく外のブラウザやアプリで開かせる */
const APP_LINK_DOMAINS = new Set(['x.com', 'twitter.com', 'instagram.com', 'youtube.com', 'youtu.be', 'tiktok.com', 'facebook.com', 'github.com']);

export function isAppLinkDomain(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, '');
    if (APP_LINK_DOMAINS.has(hostname)) return true;
    for (const root of APP_LINK_DOMAINS) if (hostname.endsWith(`.${root}`)) return true;
    return false;
  } catch {
    return false;
  }
}

/** `openExternalBrowser=1` を足す。`#` があればその前に入れる */
export function appendOpenExternalBrowser(url: string): string {
  if (url.includes('openExternalBrowser=')) return url;
  const hashIdx = url.indexOf('#');
  const base = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const fragment = hashIdx >= 0 ? url.slice(hashIdx) : '';
  return `${base}${base.includes('?') ? '&' : '?'}openExternalBrowser=1${fragment}`;
}

const URL_REGEX = /https?:\/\/[^\s"'<>\])}]+/g;

/** 包まない URL（計測リンク、LIFF、LINE のディープリンク） */
const SKIP_PATTERNS = [/\/t\/[0-9a-f-]{36}/, /liff\.line\.me/, /line\.me\/R\//, /your-worker-name/];

function shouldSkip(url: string, skipPrefixes: string[]): boolean {
  if (SKIP_PATTERNS.some((p) => p.test(url))) return true;
  return skipPrefixes.some((prefix) => prefix && url.startsWith(`${prefix}/t/`));
}

function extractUrls(content: string, skipPrefixes: string[]): Set<string> {
  const urls = new Set<string>();
  for (const match of content.matchAll(URL_REGEX)) {
    // URL は ASCII だけ。続けて書いた日本語（「…/page。」）を URL に含めない
    const url = (match[0].match(/^[\x21-\x7E]+/)?.[0] ?? '').replace(/[.,;:!?)]+$/, '');
    if (url && !shouldSkip(url, skipPrefixes)) urls.add(url);
  }
  return urls;
}

const SHORT_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const SHORT_CODE_LENGTH = 7;

/** 計測リンクの短いコード（62 文字 × 7 桁） */
export function generateShortCode(): string {
  const bytes = new Uint8Array(SHORT_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let code = '';
  for (const b of bytes) code += SHORT_CODE_ALPHABET[b % SHORT_CODE_ALPHABET.length];
  return code;
}

export type TrackedLinkRow = typeof trackedLinks.$inferSelect;

function isUniqueError(error: unknown, column: string): boolean {
  const message = error instanceof Error ? `${error.message} ${String((error as { cause?: unknown }).cause ?? '')}` : String(error);
  return new RegExp(`UNIQUE.*${column}`, 'i').test(message);
}

/**
 * 自動で作る計測リンク。(URL, アカウント) ごとに1行を使い回す（dedup_key は `<line_account_id>|<original_url>`）。無効にされていたら有効に戻す（送る本文に入るため）。
 */
export async function getOrCreateAutoTrackedLink(input: { originalUrl: string; lineAccountId: string | null }): Promise<TrackedLinkRow> {
  const dedupKey = `${input.lineAccountId ?? ''}|${input.originalUrl}`;
  const find = async () => {
    const [row] = await db.select().from(trackedLinks).where(eq(trackedLinks.dedupKey, dedupKey)).limit(1);
    return row ?? null;
  };
  const reactivate = async (link: TrackedLinkRow): Promise<TrackedLinkRow> => {
    if (link.isActive) return link;
    const now = jstNow();
    await db.update(trackedLinks).set({ isActive: 1, updatedAt: now }).where(eq(trackedLinks.id, link.id));
    return { ...link, isActive: 1, updatedAt: now };
  };
  const existing = await find();
  if (existing) return reactivate(existing);

  const now = jstNow();
  for (let attempt = 1; ; attempt++) {
    try {
      const [row] = await db
        .insert(trackedLinks)
        .values({
          id: crypto.randomUUID(),
          name: `auto: ${input.originalUrl.slice(0, 60)}`,
          originalUrl: input.originalUrl,
          lineAccountId: input.lineAccountId,
          shortCode: generateShortCode(),
          dedupKey,
          isActive: 1,
          clickCount: 0,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      return row!;
    } catch (error) {
      // 同時に送った別の配信が先に作った
      if (isUniqueError(error, 'dedup_key')) {
        const winner = await find();
        if (winner) return reactivate(winner);
      }
      if (attempt < 3 && isUniqueError(error, 'short_code')) continue;
      throw error;
    }
  }
}

/** 計測リンクの土台の URL。`account_settings` の `__global__`・`tracked_link_base_url` があればそれ、無ければ Worker の URL */
export async function resolveTrackedLinkBaseUrl(workerUrl: string): Promise<string> {
  const [row] = await db
    .select({ value: accountSettings.value })
    .from(accountSettings)
    .where(and(eq(accountSettings.lineAccountId, '__global__'), eq(accountSettings.key, 'tracked_link_base_url')))
    .limit(1);
  if (row?.value) {
    try {
      const stored = JSON.parse(row.value) as unknown;
      if (typeof stored === 'string' && stored) return stored;
    } catch {
      // 読めない値は無いものとして扱う
    }
  }
  return workerUrl.replace(/\/$/, '');
}

interface TrackedUrl {
  trackingUrl: string;
  originalUrl: string;
}

async function createTrackingMap(urls: Set<string>, linkBase: string, lineAccountId: string | null): Promise<Map<string, TrackedUrl>> {
  const entries = await Promise.all(
    [...urls].map(async (url) => {
      const link = await getOrCreateAutoTrackedLink({ originalUrl: url, lineAccountId });
      return [url, { trackingUrl: `${linkBase}/t/${link.shortCode ?? link.id}`, originalUrl: url }] as const;
    }),
  );
  return new Map(entries);
}

function isTrackableHttpUrl(u: string): boolean {
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Flex の action・defaultAction の uri（と altUri.desktop）を訪ねる。画像の url は包まない（LINE が画像として読むため） */
function visitActionUris(node: unknown, visit: (holder: Record<string, unknown>, key: string) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) visitActionUris(child, visit);
    return;
  }
  const obj = node as Record<string, unknown>;
  for (const key of ['action', 'defaultAction']) {
    const action = obj[key] as Record<string, unknown> | undefined;
    if (action && action.type === 'uri') {
      if (typeof action.uri === 'string') visit(action, 'uri');
      const alt = action.altUri as Record<string, unknown> | undefined;
      if (alt && typeof alt.desktop === 'string') visit(alt, 'desktop');
    }
  }
  for (const value of Object.values(obj)) visitActionUris(value, visit);
}

export interface AutoTrackResult {
  messageType: string;
  content: string;
}

/**
 * 本文の URL を計測リンクに置き換える。型は変えない。
 * - text: アプリのドメインは計測せず `openExternalBrowser=1` だけ足す（LINE のプレビューを残す）
 * - flex: uri の action だけを包む。アプリのドメインは計測リンクに `openExternalBrowser=1`
 * - image: 何もしない
 */
export async function autoTrackContent(
  messageType: string,
  content: string,
  workerUrl: string,
  options: { lineAccountId?: string | null } = {},
): Promise<AutoTrackResult> {
  if (messageType === 'image') return { messageType, content };
  const workerBase = workerUrl.replace(/\/$/, '');
  let urls = extractUrls(content, [workerBase]);
  if (urls.size === 0) return { messageType, content };

  const linkBase = await resolveTrackedLinkBaseUrl(workerUrl);
  if (linkBase !== workerBase) {
    urls = new Set([...urls].filter((u) => !u.startsWith(`${linkBase}/t/`)));
    if (urls.size === 0) return { messageType, content };
  }
  const lineAccountId = options.lineAccountId ?? null;

  if (messageType === 'text') {
    const trackable = new Set([...urls].filter((u) => !isAppLinkDomain(u)));
    const map = trackable.size > 0 ? await createTrackingMap(trackable, linkBase, lineAccountId) : new Map<string, TrackedUrl>();
    let result = content;
    for (const url of urls) {
      const replacement = isAppLinkDomain(url) ? appendOpenExternalBrowser(url) : (map.get(url)?.trackingUrl ?? url);
      result = result.split(url).join(replacement);
    }
    return { messageType: 'text', content: result };
  }

  let tree: unknown;
  try {
    tree = JSON.parse(content);
  } catch {
    return { messageType, content };
  }
  const skipPrefixes = linkBase !== workerBase ? [workerBase, linkBase] : [workerBase];
  const actionUris = new Set<string>();
  visitActionUris(tree, (holder, key) => actionUris.add(holder[key] as string));
  const trackable = new Set([...actionUris].filter((u) => isTrackableHttpUrl(u) && !shouldSkip(u, skipPrefixes)));
  if (trackable.size === 0) return { messageType, content };
  const map = await createTrackingMap(trackable, linkBase, lineAccountId);
  visitActionUris(tree, (holder, key) => {
    const original = holder[key] as string;
    const tracked = map.get(original);
    if (!tracked) return;
    holder[key] = isAppLinkDomain(original) ? appendOpenExternalBrowser(tracked.trackingUrl) : tracked.trackingUrl;
  });
  return { messageType, content: JSON.stringify(tree) };
}

// ─── 友だちの印の署名 ─────────────────────────────────────────────────────────

// 配った URL の `fs` が版を替えても通るように、鍵、文字列、長さを変えない。
// 文字列にリンクの code（URL に出ている形。短縮コードか ID）を入れるので、
// 転送された本文の `f`＋`fs` を別のリンクに使い回せない。鍵は env の API_KEY（作り直すと配った `fs` は合わなくなり、
// LINE アプリの中では LIFF で本人を確かめ直す）
const FRIEND_SIGNATURE_LABEL = 'line-cast:tracked-link-friend:v1';

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function friendMac(linkCode: string, friendId: string): Promise<Uint8Array> {
  if (!env.API_KEY) throw new Error('tracked_link_signing_secret_missing');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.API_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${FRIEND_SIGNATURE_LABEL}\n${linkCode}\n${friendId}`));
  return new Uint8Array(mac).slice(0, 16);
}

/** `fs` に入れる署名（HMAC-SHA256(API_KEY, ラベル\nリンクの code\n友だち ID) の先頭 16 バイトを base64url） */
export async function signTrackedLinkFriend(linkCode: string, friendId: string): Promise<string> {
  return base64Url(await friendMac(linkCode, friendId));
}

/** `/t/:linkCode` で `f` と `fs` を確かめる（時間一定で比べる） */
export async function verifyTrackedLinkFriend(
  linkCode: string | null | undefined,
  friendId: string | null | undefined,
  signature: string | null | undefined,
): Promise<boolean> {
  if (!linkCode || !friendId || !signature || !env.API_KEY) return false;
  const expected = base64Url(await friendMac(linkCode, friendId));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

/** `https://…/t/<code>?…` の `<code>`（URL に出ている形のまま） */
function trackedLinkCode(url: string, base: string): string {
  return url.slice(`${base}/t/`.length).split(/[?#/]/)[0] ?? '';
}

/**
 * 1人宛ての本文の `/t/` リンクに `f=<friendId>&fs=<署名>` を足す。
 * 同じ本文を大勢に送る multicast・broadcast には使わない（全員のクリックが1人に付くため）。
 */
export async function appendFriendToTrackedLinks(content: string, workerUrl: string, friendId: string | null | undefined): Promise<string> {
  if (!friendId || !content.includes('/t/')) return content;
  const workerBase = workerUrl.replace(/\/$/, '');
  const linkBase = await resolveTrackedLinkBaseUrl(workerUrl);
  const bases = [...new Set([workerBase, linkBase])];
  // 置き換えは同期で行うので、署名を先に作っておく
  const targets: { match: string; url: string; trailing: string; code: string }[] = [];
  for (const match of content.match(URL_REGEX) ?? []) {
    // URL は ASCII だけ。続く日本語や文末の記号は URL の外に出す
    const ascii = match.match(/^[\x21-\x7E]+/)?.[0] ?? '';
    const punct = ascii.match(/[.,;:!?)]+$/)?.[0] ?? '';
    const url = punct ? ascii.slice(0, -punct.length) : ascii;
    const base = bases.find((b) => url.startsWith(`${b}/t/`));
    if (!base || /[?&]f=/.test(url)) continue;
    const code = trackedLinkCode(url, base);
    if (code) targets.push({ match, url, trailing: match.slice(url.length), code });
  }
  const signatures = new Map<string, string>();
  for (const t of targets) if (!signatures.has(t.code)) signatures.set(t.code, await signTrackedLinkFriend(t.code, friendId));
  const byMatch = new Map(targets.map((t) => [t.match, t]));
  return content.replace(URL_REGEX, (match) => {
    const t = byMatch.get(match);
    if (!t) return match;
    const sep = t.url.includes('?') ? '&' : '?';
    return `${t.url}${sep}f=${encodeURIComponent(friendId)}&fs=${signatures.get(t.code)}${t.trailing}`;
  });
}

/**
 * 1人宛ての送信の飾り付け。シナリオの cron と即時の step 1 が同じものを使う。
 * 1. `{{liff_id}}` を送るアカウントの LIFF ID にする（無ければ残してログ）
 * 2. workerUrl があれば URL を計測リンクにし、`/t/` に友だちの印を足す
 */
export async function decorateForFriendPush(
  messageType: string,
  content: string,
  workerUrl: string | undefined,
  options: { lineAccountId: string | null; friendId: string },
): Promise<AutoTrackResult> {
  let rendered = content;
  if (/\{\{\s*liff_id\s*\}\}/.test(content)) {
    let liffId: string | null = null;
    if (options.lineAccountId) {
      const [account] = await db
        .select({ liffId: lineAccounts.liffId })
        .from(lineAccounts)
        .where(eq(lineAccounts.id, options.lineAccountId))
        .limit(1);
      liffId = account?.liffId ?? null;
    }
    if (liffId) {
      rendered = renderBroadcastMessageContent(messageType, content, { liffId });
    } else {
      console.error(`[decorate] {{liff_id}} in content but no LIFF resolvable (account=${options.lineAccountId ?? 'none'}) — left unresolved`);
    }
  }
  if (!workerUrl) return { messageType, content: rendered };
  const tracked = await autoTrackContent(messageType, rendered, workerUrl, { lineAccountId: options.lineAccountId });
  const content2 = await appendFriendToTrackedLinks(tracked.content, workerUrl, options.friendId);
  return { messageType: tracked.messageType, content: content2 };
}
