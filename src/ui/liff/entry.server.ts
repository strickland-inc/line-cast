import type { Context } from 'hono';
import { env } from 'void/env';
import { liffIdFromUrl, resolvePage, type LiffPage } from './params';
import { LIFF_SDK_URL } from './sdk';

export interface LiffEntryProps {
  defaultLiffId: string;
  calendarConnectionId: string;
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
