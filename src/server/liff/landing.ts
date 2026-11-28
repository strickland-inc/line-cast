// 友だち追加の着地ページ（`GET /r/:ref`、`GET /r/:ref/help`、`GET /o`）。
// ref_tracking はここでは書かない（callback と /api/liff/link が書く。二重に数えないため）。
import { buildOgForLiffPath, isLinkPreviewBot } from '../acquisition';
import { liffIdFromUrl, resolveLandingLiffUrl } from './destination';
import { html, text, type PageOutcome } from './outcome';
import { detectDevice, helpPage, loginUnconfiguredPage, openInLinePage, qrPage } from './pages';

/** LIFF の中の画面のうち、友だち追加の確認を持つものだけを通す（page=book・form は通さない） */
const PAGE_PASSTHROUGH = new Set(['salon-book', 'event', 'event-me', 'webinar']);
const LANDING_KEYS = ['form', 'account', 'gate', 'xh', 'ig', 'iga', 'igan'] as const;
const AD_KEYS = ['gclid', 'fbclid', 'twclid', 'ttclid', 'utm_source', 'utm_medium', 'utm_campaign'] as const;

function appendPage(params: URLSearchParams, query: URLSearchParams): void {
  const page = query.get('page');
  if (page && PAGE_PASSTHROUGH.has(page)) params.set('page', page);
  for (const key of ['id', 'slug']) {
    const value = query.get(key);
    if (value) params.set(key, value);
  }
}

/** `GET /r/:ref` */
export async function landingPage(input: { ref: string; url: URL; userAgent: string | undefined }): Promise<PageOutcome> {
  const query = input.url.searchParams;
  const liffUrl = await resolveLandingLiffUrl({ ref: input.ref, account: query.get('account') ?? '', pool: query.get('pool') ?? '' });
  if (!liffUrl) return html(loginUnconfiguredPage(), 503);

  const params = new URLSearchParams();
  const liffId = liffIdFromUrl(liffUrl);
  if (liffId) params.set('liffId', liffId);
  if (input.ref) params.set('ref', input.ref);
  for (const key of LANDING_KEYS) {
    const value = query.get(key);
    if (value) params.set(key, value);
  }
  appendPage(params, query);
  for (const key of AD_KEYS) {
    const value = query.get(key);
    if (value) params.set(key, value);
  }
  const liffTarget = params.size ? `${liffUrl}?${params.toString()}` : liffUrl;
  // プールで選び直して別のアカウントに飛ばないよう、決めた URL を案内のページに渡す
  const helpUrl = `/r/${encodeURIComponent(input.ref)}/help?t=${encodeURIComponent(liffTarget)}`;

  const device = detectDevice(input.userAgent);
  if (device.isMobile) return html(openInLinePage({ liffTarget, device, message: '友達追加して始める', helpUrl }));
  return html(qrPage(liffTarget));
}

/** `GET /r/:ref/help`。`t` は `https://liff.line.me/` で始まるときだけ使う（開いたリダイレクトにしない） */
export function landingHelpPage(input: { ref: string; url: URL; userAgent: string | undefined }): PageOutcome {
  const t = input.url.searchParams.get('t') ?? '';
  let displayUrl: string;
  if (t && /^https:\/\/liff\.line\.me\//.test(t)) {
    displayUrl = t;
  } else {
    const params = new URLSearchParams(input.url.search);
    params.delete('t');
    const qs = params.toString();
    displayUrl = `${input.url.origin}/r/${encodeURIComponent(input.ref)}${qs ? `?${qs}` : ''}`;
  }
  return html(helpPage(displayUrl, detectDevice(input.userAgent)));
}

/** `GET /o`。liffId を明示して開く。ref の解決も記録もしない。リンクプレビューのボットには OGP */
export async function openLiffPage(input: { url: URL; userAgent: string | undefined }): Promise<PageOutcome> {
  if (isLinkPreviewBot(input.userAgent)) return html(await buildOgForLiffPath(input.url));
  const liffId = input.url.searchParams.get('liffId') ?? '';
  if (!/^[0-9]+-[A-Za-z0-9]+$/.test(liffId)) return text('Invalid liffId', 400);
  const params = new URLSearchParams({ liffId });
  appendPage(params, input.url.searchParams);
  const liffTarget = `https://liff.line.me/${liffId}?${params.toString()}`;
  const device = detectDevice(input.userAgent);
  if (device.isMobile) return html(openInLinePage({ liffTarget, device, message: 'LINE で開く' }));
  return html(qrPage(liffTarget, { footer: false }));
}
