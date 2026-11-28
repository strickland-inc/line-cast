// LIFF の入口のページ（pages/index.server.ts。どこにも当たらない要求も routing.fallbacks でここに来る）の loader と head。
// 値はブラウザに埋め込まれる。秘密を入れない（LIFF ID と Google カレンダーの接続 ID は公開の値）。
import type { Context } from 'hono';
import { env } from 'void/env';
import { liffIdFromUrl, resolvePage, type LiffPage } from './params';
import { LIFF_SDK_URL } from './sdk';

export interface LiffEntryProps {
  defaultLiffId: string;
  calendarConnectionId: string;
  /** 開発のときだけ `?liffMock=` の値。本番では常に null */
  devMock: string | null;
  page: LiffPage;
}

export function liffEntryProps(c: Context): LiffEntryProps {
  const url = new URL(c.req.url);
  return {
    defaultLiffId: env.VITE_LIFF_ID || liffIdFromUrl(env.LIFF_URL),
    calendarConnectionId: env.VITE_CALENDAR_CONNECTION_ID ?? '',
    devMock: import.meta.env.DEV ? url.searchParams.get('liffMock') : null,
    page: resolvePage(url.pathname, url.searchParams),
  };
}

const TITLES: Record<LiffPage, string> = {
  link: '友だち追加',
  book: '予約',
  'salon-book': '予約',
  event: 'イベント',
  'event-me': '予約の確認',
  webinar: 'ウェビナー',
  affiliate: 'アフィリエイト',
  form: 'フォーム',
};

export interface LiffHead {
  title: string;
  titleTemplate: string;
  meta: Array<{ name: string; content: string }>;
  script: Array<{ src: string; charset: string }>;
}

/**
 * 画面の名前と LIFF SDK。SDK は Void の head の script で、版を固定した CDN の URL から読む。
 * 偽物で描くときは SDK を読まない（ネットにつながらなくても描けるように）。
 * maximum-scale=1・user-scalable=no は、拡大できなくなる（WCAG 1.4.4）ので付けない
 */
export function liffEntryHead(props: LiffEntryProps): LiffHead {
  return {
    title: TITLES[props.page],
    titleTemplate: '',
    meta: [
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { name: 'robots', content: 'noindex' },
    ],
    script: props.devMock ? [] : [{ src: LIFF_SDK_URL, charset: 'utf-8' }],
  };
}
