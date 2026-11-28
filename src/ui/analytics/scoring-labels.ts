// /admin/scoring（マイル）の表記。イベント種別の名前、付与の上限の説明、コミットの段階。

export const MILEAGE_EVENT_LABELS: Record<string, string> = {
  message_received: 'メッセージ',
  link_clicked: 'リンククリック',
  form_submitted: 'フォーム',
  booking_created: '予約',
  affiliate_conversion_approved: '紹介成果',
  webinar_watch_5m: 'ウェビナー',
  webinar_watch_15m: 'ウェビナー',
  webinar_completed: 'ウェビナー完了',
  webinar_cta_clicked: 'ウェビナーCTA',
  instagram_dm_received: 'Instagram DM',
  instagram_comment_created: 'Instagramコメント',
  instagram_story_mentioned: 'ストーリーズ',
  instagram_line_returned: 'LINE帰還',
  friend_registered: '友だち登録',
  friend_following_7d: '継続7日',
  friend_following_30d: '継続30日',
  friend_following_90d: '継続90日',
  friend_following_180d: '継続180日',
  friend_following_365d: '継続1年',
  purchase_completed: '購入完了',
};

export function mileageEventLabel(eventType: string): string {
  return MILEAGE_EVENT_LABELS[eventType] ?? eventType;
}

export interface MileageRuleConditions {
  dailyCapActions?: number;
  uniquePerSubject?: boolean;
  uniquePerSubjectPerDay?: boolean;
  uniquePerReferredFriend?: boolean;
  uniquePerReferredFriendPerSubject?: boolean;
}

/** ルールの条件から、付与の上限の説明を作る */
export function ruleLimitText(conditions: MileageRuleConditions | Record<string, unknown>): string {
  const c = conditions as MileageRuleConditions;
  if (c.uniquePerReferredFriendPerSubject) return '紹介された人・対象ごとに1回';
  if (c.uniquePerReferredFriend) return '紹介された人1人につき1回';
  if (c.uniquePerSubject) return '対象ごとに1回';
  if (c.uniquePerSubjectPerDay && c.dailyCapActions) return `同じリンクは1日1回・1日${c.dailyCapActions}件まで`;
  if (c.dailyCapActions) return `1日${c.dailyCapActions}回まで`;
  return '行動ごとに付与';
}

export type CommitmentTone = 'danger' | 'warning' | 'success' | 'neutral';

/** コミットの段階。行動の件数と保有マイルで決める */
export function commitmentLevel(actions: number, miles: number): { label: string; tone: CommitmentTone } {
  if (actions >= 30 || miles >= 200) return { label: 'コミット強', tone: 'danger' };
  if (actions >= 10 || miles >= 80) return { label: '高アクション', tone: 'warning' };
  if (actions > 0) return { label: 'アクティブ', tone: 'success' };
  return { label: 'これから', tone: 'neutral' };
}
