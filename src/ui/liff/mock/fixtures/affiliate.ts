// `?page=affiliate` の偽の API。応答は `{ success, data }` で包まない。
// 印: `empty` 未登録でマイルも案件も空、`unregistered` 未登録（マイルと案件はある）、
//     `maxlinks` リンクが上限の 20 本、`nooffers` 案件が 0 件、`fail` 全部 500。
// 状態はページを読み込み直すと初期に戻る。
import type { MockReply, MockRequest, MockRoute } from '../types';

interface MockLink {
  refCode: string;
  label: string | null;
  url: string;
  clickCount: number;
  friendAdds: number;
  conversions: number;
  conversionsPending: number;
  conversionsApproved: number;
  offerId: string | null;
  offerName: string | null;
}

const OFFERS = [
  { id: 'offer-1', name: '春の無料相談キャンペーン', description: '紹介した友だちが無料相談を予約すると報酬が入ります。', rewardAmount: 3000, rewardMiles: 50 },
  { id: 'offer-2', name: '会員登録の紹介', description: null, rewardAmount: 0, rewardMiles: 20 },
  { id: 'offer-3', name: '資料ダウンロード', description: '資料を請求した人数に応じて報酬が決まります。', rewardAmount: 500, rewardMiles: 0 },
];

function link(refCode: string, label: string | null, offerId: string | null, stats: [number, number, number, number]): MockLink {
  const offer = OFFERS.find((o) => o.id === offerId);
  return {
    refCode,
    label,
    url: `https://example.test/r/${refCode}`,
    clickCount: stats[0],
    friendAdds: stats[1],
    conversions: stats[2] + stats[3],
    conversionsPending: stats[3],
    conversionsApproved: stats[2],
    offerId,
    offerName: offer?.name ?? null,
  };
}

interface State {
  registered: boolean;
  links: MockLink[];
  serial: number;
}

let state: State | null = null;

/** 試験で、前の試験の登録とリンクを持ち越さない */
export function resetAffiliateMock(): void {
  state = null;
}

function init(req: MockRequest): State {
  if (state) return state;
  const registered = !req.scenario.has('empty') && !req.scenario.has('unregistered');
  const links = registered ? [link('gen0001', null, null, [42, 9, 2, 1]), link('off0001', 'X 用', 'offer-1', [120, 31, 6, 2])] : [];
  if (registered && req.scenario.has('maxlinks')) {
    for (let i = links.length; i < 20; i += 1) links.push(link(`fill${String(i).padStart(4, '0')}`, `リンク ${i + 1}`, null, [0, 0, 0, 0]));
  }
  state = { registered, links, serial: 100 };
  return state;
}

const SELF = { id: 'aff-mock-1', name: '試験 利用者', code: 'mockcode', commissionRate: 0, isActive: true, friendId: 'friend-mock-1' };

function notRegistered(): MockReply {
  return { status: 404, body: { success: false, error: 'Not registered as an affiliate' } };
}

/** 一覧は新しい順で返る（サーバーと同じ） */
function newestFirst(links: MockLink[]): MockLink[] {
  return [...links].reverse();
}

function offersFor(req: MockRequest, s: State) {
  if (req.scenario.has('nooffers') || req.scenario.has('empty')) return [];
  return OFFERS.map((o) => {
    const own = s.links.find((l) => l.offerId === o.id);
    return { ...o, enrolled: Boolean(own), refCode: own?.refCode ?? null, url: own?.url ?? null };
  });
}

function wallet(req: MockRequest) {
  if (req.scenario.has('empty')) {
    return {
      success: true,
      mileage: { programId: 'default', programName: 'LINE CAST マイル', available: 0, pending: 0, lifetimeEarned: 0, spent: 0 },
      history: [],
      insights: { accountCount: 1, rewardedActions: 0, referralMiles: 0, qualityReferralCount: 0, lastEarnedAt: null },
      opportunities: [],
    };
  }
  return {
    success: true,
    mileage: { programId: 'default', programName: 'LINE CAST マイル', available: 1280, pending: 40, lifetimeEarned: 1500, spent: 180 },
    history: [
      { id: 'h1', entryType: 'grant', status: 'available', amount: 100, reason: 'ウェビナーを 15 分視聴', source: 'webinar', sourceEventId: 'e1', occurredAt: '2026-11-20T10:30:00+09:00' },
      { id: 'h2', entryType: 'grant', status: 'pending', amount: 40, reason: '紹介した友だちが予約', source: 'tag_referral', sourceEventId: 'e2', occurredAt: '2026-11-21 14:05:00' },
      { id: 'h3', entryType: 'spend', status: 'available', amount: -180, reason: '特典と交換', source: 'admin', sourceEventId: null, occurredAt: '2026-11-18T09:00:00+09:00' },
      { id: 'h4', entryType: 'reversal', status: 'void', amount: 30, reason: '重複した登録の取り消し', source: 'line', sourceEventId: null, occurredAt: '2026-11-10T20:00:00+09:00' },
    ],
    insights: { accountCount: 3, rewardedActions: 12, referralMiles: 420, qualityReferralCount: 5, lastEarnedAt: '2026-11-21T14:05:00+09:00' },
    opportunities: [
      {
        id: 'friend-add:acc-b',
        type: 'friend_add',
        title: '試験用アカウント Bを友だち追加',
        description: '友だち追加で +30 mile。追加後は4アカウント分のマイルを合算できます',
        rewardMiles: 30,
        nextRewardMiles: 30,
        progressPercent: 0,
        ctaLabel: '友だち追加する',
        url: 'https://liff.line.me/2000000000-mockB/?page=affiliate&liffId=2000000000-mockB&crossAccountToken=v1.mock.token',
        targetAccountId: 'acc-b',
        completed: false,
        creditedMiles: 0,
      },
      {
        id: 'friend-add:acc-a',
        type: 'friend_add',
        title: '試験用アカウント A',
        description: '友だち登録済み・+30 mile 加算済み',
        rewardMiles: 30,
        nextRewardMiles: 0,
        progressPercent: 100,
        ctaLabel: '登録済み',
        url: 'https://liff.line.me/2000000000-mockA/?page=affiliate',
        targetAccountId: 'acc-a',
        completed: true,
        mileageStatus: 'credited',
        creditedMiles: 30,
      },
      {
        id: 'friend-add:acc-c',
        type: 'friend_add',
        title: '試験用アカウント C',
        description: '友だち登録済み・+30 mile 確定待ち',
        rewardMiles: 30,
        nextRewardMiles: 0,
        progressPercent: 100,
        ctaLabel: '登録済み',
        url: 'https://liff.line.me/2000000000-mockC/?page=affiliate',
        targetAccountId: 'acc-c',
        completed: true,
        mileageStatus: 'pending',
        creditedMiles: 0,
      },
      {
        id: 'webinar:w1',
        type: 'webinar',
        title: '体験を設計する入門ウェビナー',
        description: '続きからあと約8分で「15分視聴」+50 mile',
        rewardMiles: 150,
        nextRewardMiles: 50,
        progressPercent: 40,
        ctaLabel: '続きから参加する',
        url: 'https://liff.line.me/2000000000-mockA/?page=webinar&slug=intro',
      },
    ],
  };
}

export const routes: MockRoute[] = [
  { method: 'GET', path: /^\/api\/liff\/mileage\/me$/, handle: (req) => ({ body: wallet(req) }) },
  {
    method: 'GET',
    path: /^\/api\/liff\/affiliate\/me$/,
    handle: (req) => {
      const s = init(req);
      return s.registered ? { body: { affiliate: SELF, links: newestFirst(s.links) } } : notRegistered();
    },
  },
  {
    method: 'POST',
    path: /^\/api\/liff\/affiliate\/register$/,
    handle: (req) => {
      const s = init(req);
      if (!s.registered) {
        s.registered = true;
        s.links = [link('gen0001', null, null, [0, 0, 0, 0])];
      }
      return { body: { affiliate: SELF, links: newestFirst(s.links) } };
    },
  },
  {
    method: 'GET',
    path: /^\/api\/liff\/affiliate\/offers$/,
    handle: (req) => {
      const s = init(req);
      return s.registered ? { body: { offers: offersFor(req, s) } } : notRegistered();
    },
  },
  {
    method: 'POST',
    path: /^\/api\/liff\/affiliate\/offers\/[^/]+\/enroll$/,
    handle: (req) => {
      const s = init(req);
      if (!s.registered) return notRegistered();
      const id = decodeURIComponent(req.url.pathname.split('/')[5] ?? '');
      const offer = OFFERS.find((o) => o.id === id);
      if (!offer) return { status: 404, body: { success: false, error: 'Offer not found' } };
      const existing = s.links.find((l) => l.offerId === id);
      if (existing) return { body: { offerId: id, link: existing } };
      s.serial += 1;
      const created = link(`off${s.serial}`, null, id, [0, 0, 0, 0]);
      s.links.push(created);
      return { body: { offerId: id, link: created } };
    },
  },
  {
    method: 'POST',
    path: /^\/api\/liff\/affiliate\/links$/,
    handle: (req) => {
      const s = init(req);
      if (!s.registered) return notRegistered();
      if (s.links.length >= 20) return { status: 400, body: { success: false, error: 'Link limit reached (max 20)' } };
      const body = (req.body ?? {}) as { label?: string | null; offerId?: string | null };
      s.serial += 1;
      const created = link(`new${s.serial}`, body.label ?? null, body.offerId ?? null, [0, 0, 0, 0]);
      s.links.push(created);
      return { body: { link: created } };
    },
  },
];
