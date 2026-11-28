// アフィリエイト本人用の API（routes/api/liff/affiliate/*、routes/api/liff/mileage/me.ts）。
// 応答は `{ success, data }` で包まれていない（line-harness-oss と同じ形）ので、requestJson は使わない。
// 認証は LINE のアクセストークン。サーバーは Authorization ヘッダを読まず、GET は query、POST は body だけを受ける。
import { apiCall, LiffApiError } from '../api';

export interface AffiliateData {
  id: string;
  name: string;
  code: string;
  commissionRate: number;
  isActive: boolean;
  friendId: string;
}

export interface AffiliateLinkData {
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

export interface OfferData {
  id: string;
  name: string;
  description: string | null;
  rewardAmount: number;
  rewardMiles: number;
  enrolled: boolean;
  refCode: string | null;
  url: string | null;
}

export interface MileageData {
  programId: string;
  programName: string;
  available: number;
  pending: number;
  lifetimeEarned: number;
  spent: number;
}

export interface MileageHistoryItem {
  id: string;
  entryType: 'grant' | 'reversal' | 'spend' | 'expiration' | 'adjustment';
  status: 'pending' | 'available' | 'void';
  amount: number;
  reason: string;
  source: string;
  sourceEventId: string | null;
  occurredAt: string;
}

export interface MileageInsights {
  accountCount: number;
  rewardedActions: number;
  referralMiles: number;
  qualityReferralCount: number;
  lastEarnedAt: string | null;
}

export interface MileageOpportunity {
  id: string;
  type: 'webinar' | 'friend_add';
  title: string;
  description: string;
  rewardMiles: number;
  nextRewardMiles: number;
  progressPercent: number;
  ctaLabel: string;
  url: string;
  targetAccountId?: string;
  completed?: boolean;
  mileageStatus?: 'credited' | 'pending' | 'waiting';
  creditedMiles?: number;
}

export interface MileageWalletData {
  mileage: MileageData;
  history: MileageHistoryItem[];
  insights: MileageInsights;
  opportunities: MileageOpportunity[];
}

export interface SelfAffiliate {
  affiliate: AffiliateData;
  links: AffiliateLinkData[];
}

async function readJson<T>(res: Response): Promise<T> {
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : null;
    throw new LiffApiError(res.status, typeof error === 'string' ? error : `API ${res.status}`, body);
  }
  return body as T;
}

function getWithToken<T>(path: string, token: string, extra = ''): Promise<T> {
  return fetch(`${path}?lineAccessToken=${encodeURIComponent(token)}${extra}`).then((res) => readJson<T>(res));
}

function postWithToken<T>(path: string, token: string, extra: Record<string, unknown> = {}): Promise<T> {
  return apiCall(path, { method: 'POST', body: JSON.stringify({ lineAccessToken: token, ...extra }) }).then((res) => readJson<T>(res));
}

/** 未登録（404）は null。ほかの失敗は投げる */
export async function fetchMe(token: string): Promise<SelfAffiliate | null> {
  try {
    return await getWithToken<SelfAffiliate>('/api/liff/affiliate/me', token);
  } catch (err) {
    if (err instanceof LiffApiError && err.status === 404) return null;
    throw err;
  }
}

/** 案件の一覧が取れなくても、登録済みの画面は止めないので、失敗は空にする */
export async function fetchOffers(token: string): Promise<OfferData[]> {
  try {
    return (await getWithToken<{ offers: OfferData[] }>('/api/liff/affiliate/offers', token)).offers;
  } catch {
    return [];
  }
}

export function fetchMileage(token: string): Promise<MileageWalletData> {
  return getWithToken<MileageWalletData>('/api/liff/mileage/me', token, '&limit=20');
}

export function postRegister(token: string): Promise<SelfAffiliate> {
  return postWithToken<SelfAffiliate>('/api/liff/affiliate/register', token);
}

export async function postEnrollOffer(token: string, offerId: string): Promise<AffiliateLinkData> {
  const data = await postWithToken<{ link: AffiliateLinkData }>(`/api/liff/affiliate/offers/${encodeURIComponent(offerId)}/enroll`, token);
  return data.link;
}

export async function postAddLink(token: string, label: string | null, offerId: string | null): Promise<AffiliateLinkData> {
  const data = await postWithToken<{ link: AffiliateLinkData }>('/api/liff/affiliate/links', token, { label: label || null, offerId: offerId || null });
  return data.link;
}

const JAPANESE = /[\u3040-\u30ff\u4e00-\u9fff]/;

/** サーバーの英語の error 文を、利用者に分かる日本語にする。日本語の文（「先に案件に参加してください」）はそのまま出す */
export function describeError(err: unknown, fallback: string): string {
  if (!(err instanceof LiffApiError)) return `${fallback}通信の状態をご確認のうえ、もう一度お試しください。`;
  if (JAPANESE.test(err.message)) return err.message;
  if (err.status === 401) return 'LINE のログインの有効期限が切れました。LINE アプリでこの画面を開き直してください。';
  if (err.message.startsWith('Link limit reached')) return 'リンクの上限（20本）に達しているため、発行できません。';
  if (err.message === 'Offer not found') return 'この案件は受け付けを終了しています。画面を読み込み直してください。';
  if (err.message === 'Friend not found') return '友だちの情報が見つかりません。公式アカウントを友だち追加しているかご確認ください。';
  if (err.message === 'Not registered as an affiliate') return '紹介リンクの登録がまだです。画面を読み込み直して、登録してください。';
  return `${fallback}しばらくしてから、もう一度お試しください。`;
}
