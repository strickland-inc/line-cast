// リンクプレビューのボットに返す OGP の HTML。
import { events, forms, lineAccounts } from '@schema';
import { and, db, eq, isNull, sql } from 'void/db';

// WhatsApp は利用者の webview の UA にも入るので外す
const BOT_PATTERN =
  /(LINEdc|Twitterbot|facebookexternalhit|meta-externalagent|Discordbot|Slackbot-LinkExpanding|Slack-ImgProxy|TelegramBot|LinkedInBot|LINE-Bot)/i;

export function isLinkPreviewBot(ua: string | null | undefined): boolean {
  return !!ua && BOT_PATTERN.test(ua);
}

export interface OgParams {
  title: string;
  description?: string;
  imageUrl?: string;
  siteName: string;
  url: string;
  type?: 'website' | 'article';
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** title は 80 字、description は 200 字で切る。画像があれば summary_large_image */
export function buildOgHtml(params: OgParams): string {
  const title = escapeHtml(params.title.slice(0, 80));
  const siteName = escapeHtml(params.siteName);
  const url = escapeHtml(params.url);
  const type = params.type ?? 'website';
  const desc = params.description?.trim() ? escapeHtml(params.description.trim().slice(0, 200)) : null;
  const image = params.imageUrl?.trim() ? escapeHtml(params.imageUrl.trim()) : null;
  const descLines = desc ? [`<meta property="og:description" content="${desc}">`, `<meta name="description" content="${desc}">`] : [];
  const imageLines = image
    ? [`<meta property="og:image" content="${image}">`, `<meta name="twitter:card" content="summary_large_image">`]
    : [`<meta name="twitter:card" content="summary">`];
  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta property="og:title" content="${title}">
<meta property="og:site_name" content="${siteName}">
<meta property="og:url" content="${url}">
<meta property="og:type" content="${type}">
${descLines.join('\n')}
${imageLines.join('\n')}
</head>
<body><p>${title}</p></body>
</html>`;
}

type AccountOg = Pick<typeof lineAccounts.$inferSelect, 'name' | 'ogSiteName' | 'ogDefaultImageUrl' | 'ogDefaultDescription'>;
interface OgSource {
  name: string | null;
  description?: string | null;
  imageUrl?: string | null;
  ogTitle: string | null;
  ogDescription: string | null;
  ogImageUrl: string | null;
}

function nonEmpty(s: string | null | undefined): string | undefined {
  return s && s.trim() ? s : undefined;
}

function siteNameOf(account: AccountOg | null): string {
  return account?.ogSiteName?.trim() || account?.name?.trim() || 'LINE';
}

/** 相対パスと `//host` の画像を、ページの URL を基準に絶対 URL にする（クローラは相対の og:image を読まない） */
function absolutize(imageUrl: string | undefined, pageUrl: string): string | undefined {
  if (!imageUrl) return undefined;
  if (/^https?:\/\//i.test(imageUrl)) return imageUrl;
  try {
    return new URL(imageUrl, pageUrl).toString();
  } catch {
    return imageUrl;
  }
}

/** 計測リンク・イベント・フォームの OGP。title → description → image の順に使う */
export function resolveOg(source: OgSource, account: AccountOg | null, url: string): OgParams {
  return {
    title: nonEmpty(source.ogTitle) ?? nonEmpty(source.name) ?? siteNameOf(account),
    description: nonEmpty(source.ogDescription) ?? nonEmpty(source.description) ?? nonEmpty(account?.ogDefaultDescription),
    imageUrl: absolutize(nonEmpty(source.ogImageUrl) ?? nonEmpty(source.imageUrl) ?? nonEmpty(account?.ogDefaultImageUrl), url),
    siteName: siteNameOf(account),
    url,
  };
}

export function resolveOgForAccount(account: AccountOg | null, url: string): OgParams {
  const siteName = siteNameOf(account);
  return {
    title: siteName,
    description: nonEmpty(account?.ogDefaultDescription),
    imageUrl: absolutize(nonEmpty(account?.ogDefaultImageUrl), url),
    siteName,
    url,
  };
}

async function accountByLiffId(liffId: string | null): Promise<typeof lineAccounts.$inferSelect | null> {
  if (!liffId) return null;
  const [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.liffId, liffId)).limit(1);
  return row ?? null;
}

async function accountById(id: string | null): Promise<typeof lineAccounts.$inferSelect | null> {
  if (!id) return null;
  const [row] = await db.select().from(lineAccounts).where(eq(lineAccounts.id, id)).limit(1);
  return row ?? null;
}

/** 自分の経路を持つもの。リンクプレビューの OGP は、これら以外（LIFF の画面のパス）にだけ返す */
/** そのパスか、その下 */
const OWN_ROUTES = [
  '/api', '/admin', '/webhook', '/t', '/r', '/o', '/auth', '/pool', '/images', '/line-api', '/line-api-data', '/setup', '/health',
  '/book', '/webinar-assets', '/docs', '/openapi.json', '/__void', '/assets', '/node_modules', '/src', '/pages',
];

function isOwnRoute(pathname: string): boolean {
  // `/@vite/client` など、開発サーバーのモジュール
  if (pathname.startsWith('/@')) return true;
  return OWN_ROUTES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * どの経路にも当たらないパスか。GET のボットで、自分の経路でも
 * 静的ファイル（拡張子つき）でもないパス（`/`、`/events/:id` など LIFF の画面）。
 */
export function wantsLiffOgPreview(method: string, pathname: string, userAgent: string | null | undefined): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (!isLinkPreviewBot(userAgent)) return false;
  if (isOwnRoute(pathname)) return false;
  return !/\.[A-Za-z0-9]{1,8}$/.test(pathname);
}

/**
 * LIFF の URL（`/`、`/events/:id`、`?page=event&id=`、`?page=form&id=`、`?liffId=`）から OGP の HTML を作る。
 * - `liffId` があれば、そのアカウントに公開中のイベントだけを引く。合わなければアカウントの既定へ落とす（別アカウントのイベントを見せない）
 * - `liffId` が無ければ公開中のイベントを ID だけで引き、`single` のときだけそのアカウントの名前と画像を使う
 */
export async function buildOgForLiffPath(url: URL): Promise<string> {
  const liffId = url.searchParams.get('liffId');
  const page = url.searchParams.get('page');
  const id = url.searchParams.get('id');
  const absoluteUrl = url.toString();

  const pathMatch = url.pathname.match(/^\/events\/([^/]+)(?:\/(?:confirm|done))?\/?$/);
  const eventId = pathMatch ? decodeURIComponent(pathMatch[1]!) : page === 'event' && id ? id : null;

  if (eventId) {
    let event: typeof events.$inferSelect | null = null;
    let account: typeof lineAccounts.$inferSelect | null = null;
    const published = and(eq(events.id, eventId), isNull(events.deletedAt), eq(events.isPublished, 1));
    if (liffId) {
      account = await accountByLiffId(liffId);
      if (account) {
        const [row] = await db
          .select()
          .from(events)
          .where(
            and(
              published,
              sql`((${events.targetType} = 'single' AND ${events.lineAccountId} = ${account.id})
                OR (${events.targetType} = 'multi-account-dedup' AND EXISTS (SELECT 1 FROM json_each(${events.accountIds}) WHERE value = ${account.id})))`,
            ),
          )
          .limit(1);
        event = row ?? null;
      }
    } else {
      const [row] = await db.select().from(events).where(published).limit(1);
      event = row ?? null;
      // multi-account-dedup の line_account_id は代わりの値なので、名前と画像に使わない
      if (event?.targetType === 'single') account = await accountById(event.lineAccountId);
    }
    if (event) return buildOgHtml(resolveOg(event, account, absoluteUrl));
  }

  if (page === 'form' && id) {
    // 公開か有効かの条件は付けない
    const [form] = await db.select().from(forms).where(eq(forms.id, id)).limit(1);
    if (form) return buildOgHtml(resolveOg({ ...form, imageUrl: null }, await accountByLiffId(liffId), absoluteUrl));
  }

  return buildOgHtml(resolveOgForAccount(await accountByLiffId(liffId), absoluteUrl));
}
