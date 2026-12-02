import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Button } from '../index';
import { FriendGate, LinkFlow } from './flows';
import { detectLiffId } from './params';
import { getLiff } from './sdk';
import { bootLiff, errorMessage, type LiffSession } from './session';
import { LiffErrorView, LiffLoadingView } from './views';

const BookingPage = lazy(() => import('./booking/BookingPage'));
const FormPage = lazy(() => import('./form/FormPage'));
const SalonBooking = lazy(() => import('./salon/SalonBooking'));
const EventBooking = lazy(() => import('./event/EventBooking'));
const WebinarPage = lazy(() => import('./webinar/WebinarPage'));
const AffiliatePage = lazy(() => import('./affiliate/AffiliatePage'));

export interface LiffAppProps {
  defaultLiffId: string;
  calendarConnectionId: string;
  devMock: string | null;
}

type AppState = { kind: 'booting' } | { kind: 'redirecting' } | { kind: 'ready'; session: LiffSession } | { kind: 'error'; message: string };

export function LiffApp({ defaultLiffId, calendarConnectionId, devMock }: LiffAppProps) {
  const [state, setState] = useState<AppState>({ kind: 'booting' });
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        if (import.meta.env.DEV && devMock) {
          const { installLiffMock } = await import('./mock');
          installLiffMock(devMock, params);
        }
        const liffId = detectLiffId(params, defaultLiffId);
        if (!liffId) throw new Error('LIFF ID が見つかりません。');
        const result = await bootLiff({
          liff: getLiff(),
          liffId,
          calendarConnectionId,
          location: () => window.location,
        });
        if (active) setState(result.kind === 'ready' ? { kind: 'ready', session: result.session } : { kind: 'redirecting' });
      } catch (err) {
        if (active) setState({ kind: 'error', message: errorMessage(err, 'LIFF初期化エラー') });
      }
    })();
    return () => {
      active = false;
    };
  }, [defaultLiffId, calendarConnectionId, devMock]);

  if (state.kind === 'booting') return <LiffLoadingView />;
  if (state.kind === 'redirecting') return <LiffLoadingView label="LINE ログインに移動中" />;
  if (state.kind === 'error') {
    return (
      <LiffErrorView
        message={state.message}
        action={<ReloadButton />}
      />
    );
  }
  return (
    <PageErrorBoundary>
      <Suspense fallback={<LiffLoadingView />}>
        <PageSwitch session={state.session} />
      </Suspense>
    </PageErrorBoundary>
  );
}

function ReloadButton() {
  return (
    <Button variant="secondary" fullWidth onClick={() => window.location.reload()}>
      もう一度読み込む
    </Button>
  );
}

class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return <LiffErrorView message="画面を読み込めませんでした。通信の状態を確かめて、もう一度読み込んでください。" action={<ReloadButton />} />;
    }
    return this.props.children;
  }
}

function PageSwitch({ session }: { session: LiffSession }) {
  const { params } = session;
  switch (session.page) {
    case 'book':
      return <BookingPage session={session} />;
    case 'form':
      return <FormPage session={session} formId={params.get('id')} />;
    case 'salon-book':
      return <FriendGate session={session} kind="salon">{(ctx) => <SalonBooking ctx={ctx} />}</FriendGate>;
    case 'event': {
      const eventId = params.get('id') ?? '';
      return (
        <FriendGate session={session} kind="event">
          {(ctx) =>
            eventId ? (
              <EventBooking ctx={ctx} initial={{ kind: 'detail', eventId }} />
            ) : (
              <LiffErrorView message="イベントが指定されていません。案内のリンクから開き直してください。" />
            )
          }
        </FriendGate>
      );
    }
    case 'event-me':
      return <FriendGate session={session} kind="event">{(ctx) => <EventBooking ctx={ctx} initial={{ kind: 'history' }} />}</FriendGate>;
    case 'webinar': {
      const slug = params.get('slug') ?? '';
      return (
        <FriendGate session={session} kind="webinar">
          {(ctx) =>
            slug ? (
              <WebinarPage ctx={ctx} slug={slug} />
            ) : (
              <LiffErrorView message="ウェビナーが指定されていません。案内のリンクから開き直してください。" />
            )
          }
        </FriendGate>
      );
    }
    case 'affiliate':
      return <FriendGate session={session} kind="affiliate">{(ctx) => <AffiliatePage ctx={ctx} />}</FriendGate>;
    case 'link':
      return <LinkFlow session={session} />;
  }
}
