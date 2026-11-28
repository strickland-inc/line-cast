// /admin/affiliates。アフィリエイター・案件・成果承認の3つのタブ。
// - アフィリエイターの編集と削除、リファラルリンクの削除、案件の削除ができる
// - 成果の承認・却下は owner・admin だけ（ボタンも出さない）
// - タブ・展開・ジャーニーのカーソル・友だち検索は URL の query に置き、loader がそのタブに要るものだけ読む
// - アフィリエイター・案件・成果はアカウントに属さないので、全アカウント分を出す（見出しの説明でそう示す）
import { defineHandler, defineHead, type InferProps } from 'void';
import type { Href } from 'void/routes';
import { z } from 'zod';
import {
  createAffiliateOffer,
  deleteAffiliate,
  getAffiliateById,
  getAffiliateJourneys,
  getAffiliateReportV2,
  getConversionApprovalQueue,
  listAffiliateOffers,
  serializeAffiliate,
  serializeOffer,
  updateAffiliate,
  updateAffiliateOffer,
  type ApprovalStatus,
} from '../../../src/server/affiliates';
import {
  createAffiliateWithLink,
  deleteAffiliateLink,
  deleteAffiliateOffer,
  firstAffiliateLink,
  listAffiliateLinkViews,
  listAffiliatesWithStats,
  listOfferFormOptions,
  searchFriendCandidates,
  type AffiliateLinkView,
  type AffiliateListRow,
  type FriendCandidate,
  type NamedOption,
} from '../../../src/server/affiliates/admin-views';
import { actionError, loadSafely, pageContext, pageGuard, translateErrors } from '../../../src/server/analytics/page';
import { decideConversionApproval } from '../../../src/server/conversions';

export const head = defineHead(() => ({ title: 'アフィリエイト' }));

export const AFFILIATE_TABS = ['affiliates', 'offers', 'approvals'] as const;
export type AffiliateTab = (typeof AFFILIATE_TABS)[number];
const APPROVAL_STATUSES: readonly ApprovalStatus[] = ['pending', 'approved', 'rejected'];

/** ジャーニーの1ページの件数 */
export const JOURNEY_PAGE_SIZE = 30;
/** 成果承認の上限（ページ送りなし） */
export const APPROVAL_LIMIT = 200;

type Report = NonNullable<Awaited<ReturnType<typeof getAffiliateReportV2>>>;
type Journeys = Awaited<ReturnType<typeof getAffiliateJourneys>>;
type Approval = Awaited<ReturnType<typeof getConversionApprovalQueue>>[number];
type Offer = ReturnType<typeof serializeOffer>;

export interface AffiliateDetail {
  affiliate: ReturnType<typeof serializeAffiliate>;
  report: Report;
  links: AffiliateLinkView[];
  journeys: Journeys;
  /** このページを読んだカーソル（無ければ先頭から） */
  cursor: { beforeAt: string; beforeId: string } | null;
}

function parseTab(raw: string | undefined): AffiliateTab {
  return (AFFILIATE_TABS as readonly string[]).includes(raw ?? '') ? (raw as AffiliateTab) : 'affiliates';
}

function parseStatus(raw: string | undefined): ApprovalStatus {
  return (APPROVAL_STATUSES as readonly string[]).includes(raw ?? '') ? (raw as ApprovalStatus) : 'pending';
}

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const { canManage } = await pageContext(c);
  const origin = new URL(c.req.url).origin;
  const tab = parseTab(c.req.query('tab'));
  const status = parseStatus(c.req.query('status'));
  const openId = c.req.query('open') || null;
  const beforeAt = c.req.query('beforeAt') || '';
  const beforeId = c.req.query('beforeId') || '';
  const friendSearch = (c.req.query('friendSearch') ?? '').slice(0, 100);
  const createdId = c.req.query('created') || null;

  const empty = {
    affiliates: [] as AffiliateListRow[],
    detail: null as AffiliateDetail | null,
    detailMissing: false,
    friendCandidates: [] as FriendCandidate[],
    created: null as { name: string; refCode: string; url: string } | null,
    offers: [] as Offer[],
    options: { accounts: [] as NamedOption[], tags: [] as NamedOption[], scenarios: [] as NamedOption[] },
    approvals: [] as Approval[],
  };

  const { data, loadFailed } = await loadSafely(
    'affiliates',
    async () => {
      const out = { ...empty };
      if (tab === 'affiliates') {
        const cursor = beforeAt && beforeId ? { beforeAt, beforeId } : null;
        const [list, candidates, created] = await Promise.all([
          listAffiliatesWithStats(),
          friendSearch ? searchFriendCandidates(friendSearch) : Promise.resolve([]),
          createdId ? firstAffiliateLink(createdId, origin) : Promise.resolve(null),
        ]);
        out.affiliates = list;
        out.friendCandidates = candidates;
        out.created = created;
        if (openId) {
          const row = await getAffiliateById(openId);
          if (!row) out.detailMissing = true;
          else {
            const [report, links, journeys] = await Promise.all([
              getAffiliateReportV2(openId, {}),
              listAffiliateLinkViews(openId, origin),
              getAffiliateJourneys(openId, { limit: JOURNEY_PAGE_SIZE, ...(cursor ?? {}) }),
            ]);
            if (report) out.detail = { affiliate: serializeAffiliate(row), report, links, journeys, cursor };
            else out.detailMissing = true;
          }
        }
      } else if (tab === 'offers') {
        const [offers, options] = await Promise.all([listAffiliateOffers(), listOfferFormOptions()]);
        out.offers = offers.map(serializeOffer);
        out.options = options;
      } else {
        out.approvals = await getConversionApprovalQueue({ status, limit: APPROVAL_LIMIT, offset: 0 });
      }
      return out;
    },
    empty,
  );

  return { tab, status, openId, friendSearch, canManage, loadFailed, ...data };
});

// ─── 入力の検査 ──────────────────────────────────────

const id = (label: string) => z.string({ error: `${label}が指定されていません` }).min(1, { error: `${label}が指定されていません` });

/** 空なら undefined。数でなければ、または負なら message */
function nonNegative(message: string, integer: boolean) {
  return z
    .union([z.number(), z.string()])
    .nullish()
    .transform((v, ctx) => {
      if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) return undefined;
      const n = typeof v === 'number' ? v : Number(v.trim());
      if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) {
        ctx.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
      return n;
    });
}

const rateMessage = '報酬率は0以上の数値で入力してください';

const createAffiliateBody = z.object({
  friendId: z.string({ error: '友だちを選択してください' }).min(1, { error: '友だちを選択してください' }),
  commissionRate: nonNegative(rateMessage, false),
});

const updateAffiliateBody = z.object({
  id: id('アフィリエイター'),
  name: z.string({ error: '名前を入力してください' }).trim().min(1, { error: '名前を入力してください' }).max(100, { error: '名前は100文字以内で入力してください' }),
  commissionRate: nonNegative(rateMessage, false),
  isActive: z.boolean({ error: '状態を選んでください' }),
});

const optionalId = z
  .string()
  .nullish()
  .transform((v) => (v ? v : null));

const offerFields = {
  name: z.string({ error: '案件名は必須です' }).trim().min(1, { error: '案件名は必須です' }).max(100, { error: '案件名は100文字以内で入力してください' }),
  description: z
    .string()
    .nullish()
    .transform((v) => (v && v.trim() ? v : null)),
  rewardAmount: nonNegative('報酬額は0以上の整数で入力してください', true),
  rewardMiles: nonNegative('付与マイルは0以上の整数で入力してください', true),
  lineAccountId: optionalId,
  tagId: optionalId,
  scenarioId: optionalId,
};

const createOfferBody = z.object(offerFields);
const updateOfferBody = z.object({ id: id('案件'), ...offerFields, isActive: z.boolean({ error: '状態を選んでください' }) });

const approvalBody = z.object({
  eventId: id('成果'),
  status: z.enum(['approved', 'rejected'], { error: '承認か却下を選んでください' }),
});

const affiliateMessages = {
  'Friend not found': '選んだ友だちが見つかりません。検索し直してください。',
  'この友だちは既にアフィリエイターです': 'この友だちは既にアフィリエイターです。',
};

// 成果の承認・却下だけ owner・admin。ほかは全員
export const actions = {
  createAffiliate: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: createAffiliateBody })(async (c, { body }) => {
      const { affiliate } = await translateErrors(
        () =>
          createAffiliateWithLink({
            friendId: body.friendId,
            commissionRate: body.commissionRate,
            requestOrigin: new URL(c.req.url).origin,
          }),
        affiliateMessages,
      );
      return c.redirect(`/admin/affiliates?created=${encodeURIComponent(affiliate.id)}` as Href, 303);
    }),
  ),

  updateAffiliate: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: updateAffiliateBody })(async (_c, { body }) => {
      const row = await updateAffiliate(body.id, {
        name: body.name,
        commissionRate: body.commissionRate ?? 0,
        isActive: body.isActive,
      });
      if (!row) throw actionError(404, 'このアフィリエイターは見つかりません。一覧を読み込み直してください。');
    }),
  ),

  deleteAffiliate: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: z.object({ id: id('アフィリエイター') }) })(async (c, { body }) => {
      await deleteAffiliate(body.id);
      return c.redirect('/admin/affiliates' as Href, 303);
    }),
  ),

  deleteLink: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: z.object({ affiliateId: id('アフィリエイター'), linkId: id('リンク') }) })(async (_c, { body }) => {
      await translateErrors(() => deleteAffiliateLink(body.affiliateId, body.linkId), {
        'Affiliate link not found': 'このリンクは見つかりません。読み込み直してください。',
      });
    }),
  ),

  createOffer: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: createOfferBody })(async (_c, { body }) => {
      await createAffiliateOffer({ ...body, rewardAmount: body.rewardAmount ?? 0, rewardMiles: body.rewardMiles ?? 0 });
    }),
  ),

  updateOffer: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: updateOfferBody })(async (_c, { body }) => {
      const { id: offerId, ...rest } = body;
      await translateErrors(
        () => updateAffiliateOffer(offerId, { ...rest, rewardAmount: rest.rewardAmount ?? 0, rewardMiles: rest.rewardMiles ?? 0 }),
        { 'Offer not found': 'この案件は見つかりません。一覧を読み込み直してください。' },
      );
    }),
  ),

  deleteOffer: defineHandler(
    pageGuard(),
    defineHandler.withValidator({ body: z.object({ id: id('案件') }) })(async (_c, { body }) => {
      await deleteAffiliateOffer(body.id);
    }),
  ),

  decide: defineHandler(
    pageGuard('owner', 'admin'),
    defineHandler.withValidator({ body: approvalBody })(async (_c, { body }) => {
      await translateErrors(() => decideConversionApproval(body.eventId, body.status), {
        'Attributed conversion event not found': 'この成果は見つかりません。一覧を読み込み直してください。',
      });
    }),
  ),
};
