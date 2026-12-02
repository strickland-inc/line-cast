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
