import { getFriendById } from '../friends';
import { resolveSenderForFriend, sendAndLog } from '../line';
import { getAffiliateById } from './links';

export const AFFILIATE_NOTIFY_SOURCE = 'affiliate_notify';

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

export async function notifyAffiliateFriendAdd(affiliateId: string, offerName: string | null): Promise<void> {
  const offer = offerName?.trim() ? offerName : '汎用リンク';
  await notifyAffiliate(
    affiliateId,
    `🎉 あなたの紹介リンクから友だち追加がありました！\n案件: ${offer}\n『アフィリ』と送るとマイページで実績を確認できます`,
  );
}

export async function notifyAffiliateApproval(affiliateId: string, offerName: string | null, rewardAmount: number): Promise<void> {
  const text = offerName?.trim()
    ? `✅ 成果が承認されました！\n案件: ${offerName}\n確定報酬: ¥${new Intl.NumberFormat('en-US').format(rewardAmount)}\n『アフィリ』と送るとマイページで確認できます`
    : `✅ 成果が承認されました！\n『アフィリ』と送るとマイページで確認できます`;
  await notifyAffiliate(affiliateId, text);
}
