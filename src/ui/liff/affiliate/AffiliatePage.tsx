// `?page=affiliate`。マイルの残高と履歴、紹介リンク（1人 20 本まで）、案件への参加。
// 友だちの確認は FriendGate が済ませている。認証は LINE のアクセストークン（ID トークンではない）。
// GET は query、POST は body にトークンを載せる（サーバーが Authorization ヘッダを読まないため。URL に載るので、ログに残る危険がある）。
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, EmptyState, Notification } from '../../index';
import type { LiffPageContext } from '../session';
import { LiffErrorView, LiffLoadingView, LiffMain } from '../views';
import '../../../styles/pages/liff/affiliate.css';
import {
  describeError,
  fetchMe,
  fetchMileage,
  fetchOffers,
  postEnrollOffer,
  postRegister,
  type AffiliateLinkData,
  type MileageWalletData,
  type OfferData,
} from './api';
import { AddOfferLinkForm, LinkRow, MAX_SELF_LINKS } from './links';
import { MileageHistory, MileageOpportunities, MileageSummaryCard } from './mileage';

export interface AffiliatePageProps {
  ctx: LiffPageContext;
}

type State =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'unregistered'; wallet: MileageWalletData }
  | { phase: 'registered'; wallet: MileageWalletData; links: AffiliateLinkData[]; offers: OfferData[] };

const yen = (amount: number) => (amount > 0 ? `1件 ¥${amount.toLocaleString()}` : '報酬未設定');

export default function AffiliatePage({ ctx }: AffiliatePageProps) {
  if (!ctx.accessToken) {
    return <LiffErrorView message="LINE のログイン情報を取得できませんでした。LINE アプリでこの画面を開き直してください。" />;
  }
  return <AffiliateBody token={ctx.accessToken} />;
}

function AffiliateBody({ token }: { token: string }) {
  const [state, setState] = useState<State>({ phase: 'loading' });
  const [registering, setRegistering] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [flash, setFlash] = useState('');
  const registerSending = useRef(false);
  const focusAfterEnroll = useRef<string | null>(null);

  const load = useCallback(async () => {
    setState({ phase: 'loading' });
    try {
      const [me, wallet] = await Promise.all([fetchMe(token), fetchMileage(token)]);
      if (!me) {
        setState({ phase: 'unregistered', wallet });
        return;
      }
      setState({ phase: 'registered', wallet, links: me.links, offers: await fetchOffers(token) });
    } catch (err) {
      setState({ phase: 'error', message: describeError(err, '読み込めませんでした。') });
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  // 参加すると案件のカードは「参加できる案件」から「参加中の案件」へ移って作り直される。移った先の見出しへフォーカスを渡す
  useEffect(() => {
    const id = focusAfterEnroll.current;
    if (!id) return;
    focusAfterEnroll.current = null;
    document.getElementById(id)?.focus();
  });

  const register = async () => {
    if (registerSending.current) return;
    registerSending.current = true;
    setRegistering(true);
    setRegisterError(null);
    try {
      const data = await postRegister(token);
      const offers = await fetchOffers(token);
      setState((prev) => (prev.phase === 'unregistered' ? { phase: 'registered', wallet: prev.wallet, links: data.links, offers } : prev));
      setFlash('登録しました。紹介リンクを使えます');
    } catch (err) {
      // 画面全体のエラーにせず、ボタンのすぐ上に出して、そのまま押し直せるようにする
      setRegisterError(describeError(err, '登録できませんでした。'));
    } finally {
      registerSending.current = false;
      setRegistering(false);
    }
  };

  if (state.phase === 'loading') return <LiffLoadingView />;
  if (state.phase === 'error') {
    return (
      <LiffErrorView
        title="読み込めませんでした"
        message={state.message}
        action={
          <Button fullWidth onClick={() => void load()}>
            再読み込み
          </Button>
        }
      />
    );
  }

  if (state.phase === 'unregistered') {
    return (
      <LiffMain>
        <header className="lc-liff-header">
          <h1>マイルと紹介</h1>
          <p className="lc-liff-header__lead">貯まったマイルを確認し、紹介リンクからさらにマイルを増やせます。</p>
        </header>
        <MileageSummaryCard wallet={state.wallet} />
        <MileageOpportunities items={state.wallet.opportunities} />
        <section className="lc-liff-section" aria-labelledby="aff-register">
          <h2 id="aff-register" className="lc-liff-section__title">
            紹介リンクを使う
          </h2>
          <p>無料で登録すると、案件ごと・SNS ごとの紹介リンクを発行できます。</p>
          {registerError && (
            <Notification type="error" headingLevel={3} title="登録できませんでした">
              {registerError}
            </Notification>
          )}
          <Button fullWidth size="lg" loading={registering} loadingText="登録中" onClick={() => void register()}>
            {registerError ? 'もう一度登録する' : 'はじめる'}
          </Button>
        </section>
        <MileageHistory wallet={state.wallet} />
      </LiffMain>
    );
  }

  const { wallet, links, offers } = state;
  const atLimit = links.length >= MAX_SELF_LINKS;
  // API は新しい順。発行した順に読めるよう、古い方を先に並べる
  const ordered = [...links].reverse();
  const byOffer = new Map<string, AffiliateLinkData[]>();
  const generic: AffiliateLinkData[] = [];
  for (const l of ordered) {
    if (!l.offerId) generic.push(l);
    else byOffer.set(l.offerId, [...(byOffer.get(l.offerId) ?? []), l]);
  }
  const enrolled = offers.filter((o) => o.enrolled);
  const available = offers.filter((o) => !o.enrolled);
  const totals = links.reduce(
    (sum, l) => ({ clicks: sum.clicks + l.clickCount, friendAdds: sum.friendAdds + l.friendAdds, approved: sum.approved + l.conversionsApproved }),
    { clicks: 0, friendAdds: 0, approved: 0 },
  );

  const onEnrolled = (offerId: string, link: AffiliateLinkData) => {
    focusAfterEnroll.current = `aff-offer-${offerId}`;
    setState((prev) =>
      prev.phase !== 'registered'
        ? prev
        : {
            ...prev,
            links: [...prev.links, link],
            offers: prev.offers.map((o) => (o.id === offerId ? { ...o, enrolled: true, refCode: link.refCode, url: link.url } : o)),
          },
    );
    setFlash('案件に参加しました。紹介リンクを発行しました');
  };

  const onLinkAdded = (link: AffiliateLinkData) => {
    setState((prev) => (prev.phase !== 'registered' ? prev : { ...prev, links: [...prev.links, link] }));
    setFlash('紹介リンクを発行しました');
  };

  return (
    <LiffMain>
      <header className="lc-liff-header">
        <h1>マイルと紹介</h1>
        <p className="lc-liff-header__lead">あなたの活動と紹介の成果をまとめて確認できます。</p>
      </header>
      {/* 常に置く。あとから文が入ると読み上げられる */}
      <p role="status" className="lc-aff-flash">
        {flash}
      </p>

      <MileageSummaryCard wallet={wallet} />
      <MileageOpportunities items={wallet.opportunities} />

      <section className="lc-liff-section" aria-labelledby="aff-results">
        <header className="lc-aff-head">
          <h2 id="aff-results" className="lc-liff-section__title">
            紹介の成果
          </h2>
          <p className="lc-aff-muted">紹介した友だちが予約・視聴・購入へ進むと、追加マイルの対象になります</p>
        </header>
        <dl className="lc-aff-stats lc-aff-stats--3">
          <div>
            <dt>クリック</dt>
            <dd>{totals.clicks.toLocaleString()}</dd>
          </div>
          <div>
            <dt>友だち追加</dt>
            <dd>{totals.friendAdds.toLocaleString()}</dd>
          </div>
          <div>
            <dt>承認成果</dt>
            <dd>{totals.approved.toLocaleString()}</dd>
          </div>
        </dl>
      </section>

      {enrolled.length > 0 && (
        <section className="lc-aff-group" aria-labelledby="aff-enrolled">
          <h2 id="aff-enrolled" className="lc-aff-group__title">
            参加中の案件
          </h2>
          {enrolled.map((offer) => (
            <OfferCard key={offer.id} offer={offer} token={token} atLimit={atLimit} links={byOffer.get(offer.id) ?? []} onEnrolled={onEnrolled} onLinkAdded={onLinkAdded} />
          ))}
        </section>
      )}

      {available.length > 0 && (
        <section className="lc-aff-group" aria-labelledby="aff-available">
          <h2 id="aff-available" className="lc-aff-group__title">
            参加できる案件
          </h2>
          {available.map((offer) => (
            <OfferCard key={offer.id} offer={offer} token={token} atLimit={atLimit} links={[]} onEnrolled={onEnrolled} onLinkAdded={onLinkAdded} />
          ))}
        </section>
      )}

      {/* 案件に結び付かない昔の汎用リンクだけ。新しく発行する入口は無い */}
      {generic.length > 0 && (
        <section className="lc-liff-section" aria-labelledby="aff-generic">
          <h2 id="aff-generic" className="lc-liff-section__title">
            その他のリンク
          </h2>
          <ul className="lc-aff-links">
            {generic.map((l) => (
              <LinkRow key={l.refCode} link={l} />
            ))}
          </ul>
        </section>
      )}

      {offers.length === 0 && generic.length === 0 && (
        <section className="lc-liff-section" aria-label="案件">
          <EmptyState title="現在参加できる案件はありません" description="案件が追加されると、ここから参加できます。" />
        </section>
      )}

      <MileageHistory wallet={wallet} />
    </LiffMain>
  );
}

interface OfferCardProps {
  offer: OfferData;
  token: string;
  atLimit: boolean;
  links: AffiliateLinkData[];
  onEnrolled: (offerId: string, link: AffiliateLinkData) => void;
  onLinkAdded: (link: AffiliateLinkData) => void;
}

function OfferCard({ offer, token, atLimit, links, onEnrolled, onLinkAdded }: OfferCardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sending = useRef(false);
  const titleId = `aff-offer-${offer.id}`;

  const enroll = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      onEnrolled(offer.id, await postEnrollOffer(token, offer.id));
    } catch (err) {
      setError(describeError(err, '参加できませんでした。'));
      setBusy(false);
    } finally {
      sending.current = false;
    }
  };

  return (
    <article className="lc-aff-offer" aria-labelledby={titleId}>
      <div className="lc-aff-offer__top">
        <h3 id={titleId} className="lc-aff-offer__name" tabIndex={-1}>
          {offer.name}
        </h3>
        <p className="lc-aff-offer__rewards">
          <span className="lc-aff-reward">{yen(offer.rewardAmount)}</span>
          {offer.rewardMiles > 0 && <span className="lc-aff-reward">+{offer.rewardMiles.toLocaleString()} mile</span>}
        </p>
      </div>
      {offer.description && <p className="lc-aff-muted">{offer.description}</p>}

      {offer.enrolled ? (
        <>
          {links.length > 0 ? (
            <ul className="lc-aff-links" aria-label={`${offer.name}の紹介リンク`}>
              {links.map((l) => (
                <LinkRow key={l.refCode} link={l} />
              ))}
            </ul>
          ) : (
            <p className="lc-aff-muted">リンクを追加すると紹介を始められます</p>
          )}
          <AddOfferLinkForm token={token} offerId={offer.id} atLimit={atLimit} onAdded={onLinkAdded} />
        </>
      ) : (
        <>
          {error && (
            <Notification type="error" headingLevel={4} title="参加できませんでした">
              {error}
            </Notification>
          )}
          <Button fullWidth loading={busy} loadingText="参加中" onClick={() => void enroll()}>
            この案件に参加する
          </Button>
        </>
      )}
    </article>
  );
}
