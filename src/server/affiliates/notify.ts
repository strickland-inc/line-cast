// アフィリエイター本人への LINE 通知。
// 友だち追加（applyRefAttribution）と CV の承認で送る。失敗は記録して握りつぶし、呼び出し側を止めない。
// 送信は sendAndLog を通し messages_log に残す。
import { getFriendById } from '../friends';
import { resolveSenderForFriend, sendAndLog } from '../line';
import { getAffiliateById } from './links';

export const AFFILIATE_NOTIFY_SOURCE = 'affiliate_notify';

/** affiliates.friend_id の友だちへテキストを送る。結び付いた友だちが居なければ何もしない */
export async function notifyAffiliate(affiliateId: string, text: string): Promise<void> {
  try {
    const affiliate = await getAffiliateById(affiliateId);
    if (!affiliate?.friendId) return;
    const friend = await getFriendById(affiliate.friendId);
    if (!friend?.lineUserId) return;
    const sender = await resolveSenderForFriend(friend);
    await sendAndLog(
      sender.client,
      { type: 'push', to: { friendId: friend.id, lineUserId: friend.lineUserId }, messages: [{ type: 'text', text }] },
      { source: AFFILIATE_NOTIFY_SOURCE, deliveryType: 'push', lineAccountId: sender.lineAccountId },
    );
  } catch (error) {
    console.error('notifyAffiliate failed (non-blocking):', error);
  }
}

/** 新しい友だちがこの人のリンクから追加された。offerName が無ければ汎用リンク */
export async function notifyAffiliateFriendAdd(affiliateId: string, offerName: string | null): Promise<void> {
  const offer = offerName?.trim() ? offerName : '汎用リンク';
  await notifyAffiliate(
    affiliateId,
    `🎉 あなたの紹介リンクから友だち追加がありました！\n案件: ${offer}\n『アフィリ』と送るとマイページで実績を確認できます`,
  );
}

/** 帰属した CV が承認された。案件があれば確定報酬の行を入れる */
export async function notifyAffiliateApproval(affiliateId: string, offerName: string | null, rewardAmount: number): Promise<void> {
  const text = offerName?.trim()
    ? `✅ 成果が承認されました！\n案件: ${offerName}\n確定報酬: ¥${new Intl.NumberFormat('en-US').format(rewardAmount)}\n『アフィリ』と送るとマイページで確認できます`
    : `✅ 成果が承認されました！\n『アフィリ』と送るとマイページで確認できます`;
  await notifyAffiliate(affiliateId, text);
}
