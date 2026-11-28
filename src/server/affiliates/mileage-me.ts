// `GET /api/liff/mileage/me` の読み取り。残高と履歴は src/server/mileage の getFriendMileage。
// 財布は friends.user_id で束ねる。結び付いていない友だちは、その行だけの財布。
import { db, sql } from 'void/db';
import { signCrossAccountToken } from '../liff';
import {
  DEFAULT_MILEAGE_PROGRAM_ID,
  ensureBuiltInProgram,
  getFriendMileage,
  mileageWalletScope,
  resolveMileageMultiplier,
  type MileageRuleConditions,
} from '../mileage';
import { jstNow } from '../time';

export interface MileageSelfInsights {
  accountCount: number;
  rewardedActions: number;
  referralMiles: number;
  qualityReferralCount: number;
  lastEarnedAt: string | null;
}

const REFERRAL = sql.raw(`(ml.source = 'tag_referral' OR json_extract(ml.metadata, '$.beneficiaryType') = 'referrer')`);

export async function getMileageSelfInsights(friendId: string, programId = DEFAULT_MILEAGE_PROGRAM_ID): Promise<MileageSelfInsights> {
  await ensureBuiltInProgram(programId);
  const row = await db.get<{
    account_count: number;
    rewarded_actions: number;
    referral_miles: number;
    quality_referral_count: number;
    last_earned_at: string | null;
  }>(sql`
    WITH identity AS (SELECT user_id FROM friends WHERE id = ${friendId}),
    friend_scope AS (
      SELECT f.id, f.line_account_id FROM friends f LEFT JOIN identity ON 1 = 1
       WHERE f.id = ${friendId} OR (identity.user_id IS NOT NULL AND f.user_id = identity.user_id)
    )
    SELECT (SELECT COUNT(DISTINCT line_account_id) FROM friend_scope) AS account_count,
           COUNT(CASE WHEN ml.entry_type = 'grant' AND ml.status != 'void' THEN 1 END) AS rewarded_actions,
           COALESCE(SUM(CASE WHEN ml.status = 'available' AND ${REFERRAL} THEN ml.amount ELSE 0 END), 0) AS referral_miles,
           COUNT(DISTINCT CASE WHEN ml.entry_type = 'grant' AND ml.status != 'void' AND ${REFERRAL}
             THEN COALESCE(json_extract(ml.metadata, '$.referredUserId'), json_extract(ml.metadata, '$.referredFriendId')) END) AS quality_referral_count,
           MAX(CASE WHEN ml.entry_type = 'grant' AND ml.status != 'void' THEN ml.occurred_at END) AS last_earned_at
      FROM mileage_ledger ml
      LEFT JOIN identity ON 1 = 1
     WHERE ml.program_id = ${programId} AND ${mileageWalletScope(friendId)}`);
  return {
    accountCount: Number(row?.account_count ?? 0),
    rewardedActions: Number(row?.rewarded_actions ?? 0),
    referralMiles: Number(row?.referral_miles ?? 0),
    qualityReferralCount: Number(row?.quality_referral_count ?? 0),
    lastEarnedAt: row?.last_earned_at ?? null,
  };
}

export interface MileageEarningOpportunity {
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

const WEBINAR_EVENTS = ['webinar_watch_5m', 'webinar_watch_15m', 'webinar_completed', 'webinar_cta_clicked'] as const;

/** マイルを増やせる機会（友だち追加と、まだ取り切っていないウェビナー）。最大 10 件 */
export async function getMileageEarningOpportunitiesForFriend(friendId: string, now = jstNow()): Promise<MileageEarningOpportunity[]> {
  const [rules, webinarRows, accounts, bps] = await Promise.all([
    db.all<{ event_type: string; source: string | null; amount: number; conditions: string | null }>(sql`
      SELECT event_type, source, amount, conditions FROM mileage_rules
       WHERE program_id = ${DEFAULT_MILEAGE_PROGRAM_ID}
         AND event_type IN ('friend_registered', ${WEBINAR_EVENTS[0]}, ${WEBINAR_EVENTS[1]}, ${WEBINAR_EVENTS[2]}, ${WEBINAR_EVENTS[3]})
         AND is_active = 1
         AND (conditions IS NULL OR COALESCE(json_extract(conditions, '$.beneficiary'), 'actor') = 'actor')
         AND (valid_from IS NULL OR valid_from <= ${now})
         AND (valid_until IS NULL OR valid_until >= ${now})
       ORDER BY created_at ASC, id ASC`),
    db.all<{
      id: string;
      title: string;
      slug: string;
      duration_seconds: number;
      liff_id: string;
      max_position_seconds: number;
      cta_clicked: number;
      has_cta: number;
    }>(sql`
      WITH identity AS (SELECT user_id, line_account_id FROM friends WHERE id = ${friendId}),
      friend_scope AS (
        SELECT f.id FROM friends f LEFT JOIN identity ON 1 = 1
         WHERE f.id = ${friendId} OR (identity.user_id IS NOT NULL AND f.user_id = identity.user_id)
      )
      SELECT w.id, w.title, w.slug, w.duration_seconds, la.liff_id,
             COALESCE(MAX(v.last_position_seconds), 0) AS max_position_seconds,
             MAX(CASE WHEN v.cta_clicked_at IS NOT NULL THEN 1 ELSE 0 END) AS cta_clicked,
             MAX(CASE WHEN wc.id IS NOT NULL OR w.cta_json IS NOT NULL THEN 1 ELSE 0 END) AS has_cta
        FROM webinars w
        JOIN identity ON w.account_id = identity.line_account_id
        JOIN line_accounts la ON la.id = w.account_id
        LEFT JOIN webinar_viewers v ON v.webinar_id = w.id AND v.friend_id IN (SELECT id FROM friend_scope)
        LEFT JOIN webinar_ctas wc ON wc.webinar_id = w.id
       WHERE w.status = 'active' AND w.duration_seconds > 0 AND la.is_active = 1
         AND la.liff_id IS NOT NULL AND la.liff_id != ''
       GROUP BY w.id, w.title, w.slug, w.duration_seconds, w.updated_at, la.liff_id
       ORDER BY w.updated_at DESC, w.id ASC`),
    db.all<{ id: string; name: string; liff_id: string; is_registered: number; credited_miles: number; pending_miles: number }>(sql`
      WITH identity AS (SELECT user_id FROM friends WHERE id = ${friendId}),
      scoped_friends AS (
        SELECT f.id, f.line_account_id, f.is_following FROM friends f LEFT JOIN identity ON 1 = 1
         WHERE f.line_account_id IS NOT NULL
           AND (f.id = ${friendId} OR (identity.user_id IS NOT NULL AND f.user_id = identity.user_id))
      ),
      registered_grants AS (
        SELECT sf.line_account_id, ml.status, ml.amount
          FROM scoped_friends sf
          JOIN engagement_events ee ON ee.actor_friend_id = sf.id AND ee.event_type = 'friend_registered' AND ee.source = 'line_relationship'
          JOIN mileage_ledger ml ON ml.engagement_event_id = ee.id AND ml.program_id = 'default'
           AND ml.mileage_rule_id = 'builtin-friend-registered' AND ml.entry_type = 'grant'
      )
      SELECT la.id, la.name, la.liff_id,
             EXISTS(SELECT 1 FROM scoped_friends sf WHERE sf.line_account_id = la.id AND sf.is_following = 1) AS is_registered,
             COALESCE((SELECT SUM(amount) FROM registered_grants g WHERE g.line_account_id = la.id AND g.status = 'available'), 0) AS credited_miles,
             COALESCE((SELECT SUM(amount) FROM registered_grants g WHERE g.line_account_id = la.id AND g.status = 'pending'), 0) AS pending_miles
        FROM line_accounts la
       WHERE la.is_active = 1 AND la.liff_id IS NOT NULL AND la.liff_id != ''
       ORDER BY la.display_order ASC, la.created_at ASC, la.id ASC`),
    resolveMileageMultiplier(friendId, now).then((m) => m.bps),
  ]);

  const amounts = new Map<string, number>();
  for (const rule of rules) {
    const sourceOk =
      rule.event_type === 'friend_registered'
        ? rule.source === null || rule.source === 'line_relationship'
        : rule.source === null || rule.source === 'webinar';
    if (!sourceOk) continue;
    let conditions: MileageRuleConditions = {};
    try {
      conditions = rule.conditions ? (JSON.parse(rule.conditions) as MileageRuleConditions) : {};
    } catch {
      conditions = {};
    }
    const amount = conditions.ignoreMultiplier ? Number(rule.amount) : Math.max(1, Math.round((Number(rule.amount) * bps) / 10000));
    amounts.set(rule.event_type, (amounts.get(rule.event_type) ?? 0) + amount);
  }

  const result: Array<MileageEarningOpportunity & { secondsToNext: number }> = [];
  const friendAddReward = amounts.get('friend_registered') ?? 0;
  if (friendAddReward > 0) {
    for (const account of accounts) {
      const completed = Boolean(account.is_registered);
      const credited = Number(account.credited_miles ?? 0);
      const pending = Number(account.pending_miles ?? 0);
      const mileageStatus = !completed ? undefined : credited > 0 ? 'credited' : pending > 0 ? 'pending' : 'waiting';
      const description = !completed
        ? `友だち追加で +${friendAddReward} mile。追加後は4アカウント分のマイルを合算できます`
        : mileageStatus === 'credited'
          ? `友だち登録済み・+${credited} mile 加算済み`
          : mileageStatus === 'pending'
            ? `友だち登録済み・+${pending} mile 確定待ち`
            : '友だち登録済み・マイルは定期集計で反映されます';
      result.push({
        id: `friend-add:${account.id}`,
        type: 'friend_add',
        title: completed ? account.name : `${account.name}を友だち追加`,
        description,
        rewardMiles: friendAddReward,
        nextRewardMiles: completed ? 0 : friendAddReward,
        progressPercent: completed ? 100 : 0,
        ctaLabel: completed ? '登録済み' : '友だち追加する',
        url: `https://liff.line.me/${account.liff_id}/?page=affiliate&liffId=${encodeURIComponent(account.liff_id)}`,
        targetAccountId: account.id,
        completed,
        mileageStatus,
        creditedMiles: credited,
        secondsToNext: 0,
      });
    }
  }

  for (const webinar of webinarRows) {
    const duration = Number(webinar.duration_seconds);
    const position = Math.max(0, Math.min(duration, Number(webinar.max_position_seconds)));
    const candidates = [
      { seconds: 300, amount: duration >= 300 ? (amounts.get('webinar_watch_5m') ?? 0) : 0, label: '5分視聴' },
      { seconds: 900, amount: duration >= 900 ? (amounts.get('webinar_watch_15m') ?? 0) : 0, label: '15分視聴' },
      { seconds: Math.max(1, Math.floor(duration * 0.9)), amount: amounts.get('webinar_completed') ?? 0, label: '90%視聴完了' },
    ];
    const milestones = candidates.filter((m) => m.amount > 0 && position < m.seconds).sort((a, b) => a.seconds - b.seconds);
    const ctaReward = webinar.has_cta && !webinar.cta_clicked ? (amounts.get('webinar_cta_clicked') ?? 0) : 0;
    const rewardMiles = milestones.reduce((s, m) => s + m.amount, 0) + ctaReward;
    if (rewardMiles <= 0) continue;
    const next = milestones[0];
    const secondsToNext = next ? Math.max(0, next.seconds - position) : duration;
    const minutes = Math.max(1, Math.ceil(secondsToNext / 60));
    const description = next
      ? position > 0
        ? `続きからあと約${minutes}分で「${next.label}」+${next.amount} mile`
        : `まず${next.label}で +${next.amount} mile`
      : `配信内の案内を確認すると +${ctaReward} mile`;
    result.push({
      id: `webinar:${webinar.id}`,
      type: 'webinar',
      title: webinar.title,
      description,
      rewardMiles,
      nextRewardMiles: next?.amount ?? ctaReward,
      progressPercent: Math.min(100, Math.max(0, Math.round((position / duration) * 100))),
      ctaLabel: position > 0 ? '続きから参加する' : '今すぐ参加する',
      url: `https://liff.line.me/${webinar.liff_id}/?page=webinar&slug=${encodeURIComponent(webinar.slug)}`,
      secondsToNext,
    });
  }

  return result
    .sort((a, b) => a.secondsToNext - b.secondsToNext || b.rewardMiles - a.rewardMiles)
    .slice(0, 10)
    .map(({ secondsToNext: _skip, ...rest }) => rest);
}

/**
 * `GET /api/liff/mileage/me` の中身。未達成の友だち追加の機会には、users に結び付いた友だちだけ
 * `crossAccountToken`（15 分有効）を URL に足す。
 */
export async function getMileageWallet(friend: { id: string; userId: string | null }, limit: number) {
  const [{ summary: mileage, history }, insights, raw] = await Promise.all([
    getFriendMileage(friend.id, { limit }),
    getMileageSelfInsights(friend.id),
    getMileageEarningOpportunitiesForFriend(friend.id),
  ]);
  const opportunities = await Promise.all(
    raw.map(async (o) => {
      if (o.type !== 'friend_add' || o.completed || !o.targetAccountId || !friend.userId) return o;
      const token = await signCrossAccountToken({ userId: friend.userId, targetAccountId: o.targetAccountId });
      return { ...o, url: `${o.url}${o.url.includes('?') ? '&' : '?'}crossAccountToken=${encodeURIComponent(token)}` };
    }),
  );
  return { mileage, history, insights, opportunities };
}
