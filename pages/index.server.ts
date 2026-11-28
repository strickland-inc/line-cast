// `/` は LINE に登録した LIFF のエンドポイント。`?page=` で画面を選ぶ（src/ui/liff/LiffApp.tsx）。
// どのルートにも当たらない要求も void.config.ts の routing.fallbacks でここに来る（SPA のフォールバック）。
// 来たのが HTML を求める GET のときだけ LIFF を返し、
// 欠けたスクリプトや画像、`/webhook`・`/docs`・`/openapi.json` は 404 にする。
import { defineHandler, defineHead, type InferProps } from 'void';
import { liffEntryHead, liffEntryProps, type LiffEntryProps } from '../src/ui/liff/entry.server';

export type Props = InferProps<typeof loader>;

const NEVER_LIFF = /^\/(webhook|openapi\.json|docs)(\/|$)/;

export const loader = defineHandler((c) => {
  const original = c.originalUrl();
  if (original) {
    const wantsHtml = (c.req.header('accept') ?? '').includes('text/html');
    if (!wantsHtml || NEVER_LIFF.test(original.pathname)) return c.notFound();
  }
  return liffEntryProps(c);
});

export const head = defineHead<LiffEntryProps>((_c, props) => liffEntryHead(props));
