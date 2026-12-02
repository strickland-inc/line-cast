import { accountSettings, lineAccounts, trackedLinks } from '@schema';
import { and, db, eq } from 'void/db';
import { env } from 'void/env';
import { jstNow } from '../time';
import { renderBroadcastMessageContent } from './render';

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

export function appendOpenExternalBrowser(url: string): string {
  if (url.includes('openExternalBrowser=')) return url;
  const hashIdx = url.indexOf('#');
  const base = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const fragment = hashIdx >= 0 ? url.slice(hashIdx) : '';
  return `${base}${base.includes('?') ? '&' : '?'}openExternalBrowser=1${fragment}`;
}

const URL_REGEX = /https?:\/\/[^\s"'<>\])}]+/g;

const SKIP_PATTERNS = [/\/t\/[0-9a-f-]{36}/, /liff\.line\.me/, /line\.me\/R\//, /your-worker-name/];

function shouldSkip(url: string, skipPrefixes: string[]): boolean {
  if (SKIP_PATTERNS.some((p) => p.test(url))) return true;
  return skipPrefixes.some((prefix) => prefix && url.startsWith(`${prefix}/t/`));
}

function extractUrls(content: string, skipPrefixes: string[]): Set<string> {
  const urls = new Set<string>();
  for (const match of content.matchAll(URL_REGEX)) {
    const url = (match[0].match(/^[\x21-\x7E]+/)?.[0] ?? '').replace(/[.,;:!?)]+$/, '');
    if (url && !shouldSkip(url, skipPrefixes)) urls.add(url);
  }
  return urls;
}

const SHORT_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const SHORT_CODE_LENGTH = 7;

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
      if (isUniqueError(error, 'dedup_key')) {
        const winner = await find();
        if (winner) return reactivate(winner);
      }
      if (attempt < 3 && isUniqueError(error, 'short_code')) continue;
      throw error;
    }
  }
}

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

export async function signTrackedLinkFriend(linkCode: string, friendId: string): Promise<string> {
  return base64Url(await friendMac(linkCode, friendId));
}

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

function trackedLinkCode(url: string, base: string): string {
  return url.slice(`${base}/t/`.length).split(/[?#/]/)[0] ?? '';
}

export async function appendFriendToTrackedLinks(content: string, workerUrl: string, friendId: string | null | undefined): Promise<string> {
  if (!friendId || !content.includes('/t/')) return content;
  const workerBase = workerUrl.replace(/\/$/, '');
  const linkBase = await resolveTrackedLinkBaseUrl(workerUrl);
  const bases = [...new Set([workerBase, linkBase])];
  const targets: { match: string; url: string; trailing: string; code: string }[] = [];
  for (const match of content.match(URL_REGEX) ?? []) {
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
