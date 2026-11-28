// ローカルの開発用の見本データ。`npm run db:seed`（void db seed --yes）が D1 を作り直してから入れる。
// 人・会社・電話番号・メール・鍵はすべて作り物。乱数は種を固定してあるので、毎回同じ内容になる。
// 日付は 2026-11-28 を「今日」として決め打ちにしてある（ホームの「今日・今週の友だち追加」は実際の今日から数える）。
import { defineSeed } from 'void/seed';

const BASE = Date.UTC(2026, 10, 28, 3, 0, 0); // 2026-11-28 12:00 JST
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** 今日から daysAgo 日前の hour:minute（JST）を、db の書き方（…+09:00）で返す */
function jst(daysAgo: number, hour = 12, minute = 0): string {
  const day = new Date(BASE - daysAgo * DAY + 9 * 60 * MIN);
  const ymd = day.toISOString().slice(0, 10);
  return `${ymd}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000+09:00`;
}
/** datetime('now') の列（UTC、空白区切り） */
function utc(daysAgo: number, hour = 3, minute = 0): string {
  const day = new Date(BASE - daysAgo * DAY);
  return `${day.toISOString().slice(0, 10)} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}
/** 予約の starts_at（UTC、Z）。daysAgo が負なら未来 */
function slot(daysAgo: number, hourJst: number, minute = 0): string {
  const ymd = new Date(BASE - daysAgo * DAY + 9 * 60 * MIN).toISOString().slice(0, 10);
  return new Date(Date.parse(`${ymd}T00:00:00.000Z`) + (hourJst - 9) * 60 * MIN + minute * MIN).toISOString();
}
function addMinutes(iso: string, minutes: number): string {
  return new Date(Date.parse(iso) + minutes * MIN).toISOString();
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261128);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
const hex = (length: number): string => Array.from({ length }, () => Math.floor(rand() * 16).toString(16)).join('');

async function each<T>(rows: readonly T[], insert: (row: T) => Promise<unknown>): Promise<void> {
  for (const row of rows) await insert(row);
}

const FAMILY = ['山田', '佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '中村', '小林', '加藤', '吉田', '山本'] as const;
const GIVEN = ['花子', '太郎', '美咲', '健太', '結衣', '大輔', '愛', '翔太', '真由', '拓也', '彩', '直樹', '菜々子', '悠斗'] as const;

export default defineSeed<typeof import('./schema')>(async ({ db, schema }) => {
  const accountId = 'acc-demo-0001';

  // ── LINE アカウント ───────────────────────────────────────────
  await db.insert(schema.lineAccounts).values({
    id: accountId,
    channelId: '1234567890',
    name: 'サンプル美容室 公式アカウント',
    channelAccessToken: 'dummy-channel-access-token-not-a-real-token',
    channelSecret: 'dummy-channel-secret-not-real',
    isActive: 1,
    country: 'JP',
    role: 'main',
    displayOrder: 0,
    loginChannelId: '1234567891',
    liffId: '1234567890-dummyliff',
    createdAt: jst(60),
    updatedAt: jst(60),
  });

  // ── スタッフ（管理画面にログインする人）と担当者 ─────────────────
  // 見本のスタッフのキーは毎回乱数で作る。手元では .env の API_KEY で owner として入る
  await each(
    [
      { id: 'sm-owner', name: '見本 オーナー', email: 'owner@example.com', role: 'owner' as const, apiKey: crypto.randomUUID() },
      { id: 'sm-admin', name: '見本 管理者', email: 'admin@example.com', role: 'admin' as const, apiKey: crypto.randomUUID() },
      { id: 'sm-staff', name: '見本 スタッフ', email: 'staff@example.com', role: 'staff' as const, apiKey: crypto.randomUUID() },
    ],
    (r) => db.insert(schema.staffMembers).values({ ...r, isActive: 1, createdAt: jst(60), updatedAt: jst(60) }),
  );
  await each(
    [
      { id: 'op-1', name: '田村 まゆ', email: 'tamura@example.com', role: 'admin' as const },
      { id: 'op-2', name: '森 けんじ', email: 'mori@example.com', role: 'operator' as const },
    ],
    (r) => db.insert(schema.operators).values({ ...r, isActive: 1, createdAt: jst(60), updatedAt: jst(60) }),
  );

  // ── タグ ──────────────────────────────────────────────────────
  const tagDefs = [
    { id: 'tag-new', name: '新規', color: '#2563EB' },
    { id: 'tag-regular', name: '常連', color: '#16A34A' },
    { id: 'tag-visited', name: '来店済み', color: '#9333EA' },
    { id: 'tag-campaign', name: 'キャンペーン反応', color: '#EA580C' },
    { id: 'tag-cut', name: 'カット希望', color: '#0891B2' },
    { id: 'tag-color', name: 'カラー希望', color: '#DB2777' },
    { id: 'tag-vip', name: 'VIP', color: '#CA8A04' },
    { id: 'tag-dm', name: 'DM不要', color: '#64748B' },
  ];
  await each(tagDefs, (t) => db.insert(schema.tags).values({ ...t, createdAt: jst(58) }));

  // ── 友だち 40 人 ───────────────────────────────────────────────
  const friendIds: string[] = [];
  const friendNames: string[] = [];
  const usedNames = new Set<string>();
  for (let i = 0; i < 40; i++) {
    let name = '';
    do name = `${pick(FAMILY)} ${pick(GIVEN)}`;
    while (usedNames.has(name));
    usedNames.add(name);
    const id = `fr-${String(i + 1).padStart(3, '0')}`;
    // 古い順に並べ、最後の 3 人が今日、その前の 4 人が今週
    const daysAgo = i >= 37 ? 0 : i >= 33 ? 1 + (i - 33) : 7 + Math.floor(((39 - i) / 40) * 40);
    const created = jst(daysAgo, 9 + Math.floor(rand() * 10), Math.floor(rand() * 60));
    const blocked = i === 5 || i === 12 || i === 21;
    const score = Math.floor(rand() * 60);
    friendIds.push(id);
    friendNames.push(name);
    await db.insert(schema.friends).values({
      id,
      lineUserId: `U${hex(32)}`,
      displayName: name,
      statusMessage: i % 5 === 0 ? 'よろしくお願いします' : null,
      isFollowing: blocked ? 0 : 1,
      score,
      lastRefCode: i % 3 === 0 ? 'instagram' : i % 3 === 1 ? 'flyer' : null,
      firstFollowedAt: created,
      currentFollowStartedAt: created,
      lastFollowedAt: created,
      lastUnfollowedAt: blocked ? jst(Math.max(daysAgo - 3, 0)) : null,
      unfollowCount: blocked ? 1 : 0,
      createdAt: created,
      updatedAt: created,
      metadata: JSON.stringify(i % 4 === 0 ? { 希望メニュー: pick(['カット', 'カラー', 'パーマ']), 来店回数: String(1 + (i % 7)) } : {}),
      lineAccountId: accountId,
    });
  }

  // ── 友だちのタグ ───────────────────────────────────────────────
  const friendTagRows: Array<{ friendId: string; tagId: string; assignedAt: string }> = [];
  friendIds.forEach((friendId, i) => {
    const tags = new Set<string>();
    tags.add(i >= 30 ? 'tag-new' : i % 3 === 0 ? 'tag-regular' : 'tag-visited');
    if (i % 2 === 0) tags.add('tag-cut');
    if (i % 3 === 1) tags.add('tag-color');
    if (i % 5 === 0) tags.add('tag-campaign');
    if (i % 11 === 0) tags.add('tag-vip');
    if (i === 5 || i === 12) tags.add('tag-dm');
    for (const tagId of tags) friendTagRows.push({ friendId, tagId, assignedAt: jst(Math.max(0, 39 - i)) });
  });
  await each(friendTagRows, (r) => db.insert(schema.friendTags).values(r));

  // ── 個別チャット ───────────────────────────────────────────────
  type Msg = { dir: 'incoming' | 'outgoing'; text: string; minutesAfterStart: number };
  const threads: Array<{ friend: number; status: 'unread' | 'in_progress' | 'resolved'; operator: string | null; daysAgo: number; msgs: Msg[]; notes?: string }> = [
    {
      friend: 38, status: 'unread', operator: null, daysAgo: 0,
      msgs: [
        { dir: 'incoming', text: 'はじめまして。今週末にカットをお願いしたいのですが、空きはありますか？', minutesAfterStart: 0 },
      ],
    },
    {
      friend: 36, status: 'unread', operator: null, daysAgo: 0,
      msgs: [
        { dir: 'outgoing', text: 'ご登録ありがとうございます。ご不明な点があればお気軽にメッセージください。', minutesAfterStart: 0 },
        { dir: 'incoming', text: '前髪だけの調整もお願いできますか？', minutesAfterStart: 95 },
      ],
    },
    {
      friend: 30, status: 'in_progress', operator: 'op-1', daysAgo: 1,
      msgs: [
        { dir: 'incoming', text: 'カラーの色味で迷っています。写真を送ってもいいですか？', minutesAfterStart: 0 },
        { dir: 'outgoing', text: 'もちろんです。お好みの写真をお送りください。似合う色味をご提案します。', minutesAfterStart: 12 },
        { dir: 'incoming', text: 'ありがとうございます。落ち着いたブラウン系が気になっています。', minutesAfterStart: 40 },
        { dir: 'outgoing', text: 'ブラウン系でしたら、アッシュブラウンかミルクティーブラウンがおすすめです。ご予約時にご相談ください。', minutesAfterStart: 55 },
      ],
      notes: 'カラー相談中。ブラウン系希望',
    },
    {
      friend: 22, status: 'resolved', operator: 'op-2', daysAgo: 3,
      msgs: [
        { dir: 'incoming', text: '12月の営業日を教えてください。', minutesAfterStart: 0 },
        { dir: 'outgoing', text: '12月は火曜日が定休日です。年末は 12/30 まで営業しています。', minutesAfterStart: 18 },
        { dir: 'incoming', text: 'わかりました、ありがとうございます！', minutesAfterStart: 25 },
      ],
    },
    {
      friend: 15, status: 'resolved', operator: 'op-1', daysAgo: 6,
      msgs: [
        { dir: 'incoming', text: '先日はありがとうございました。仕上がりに大満足です。', minutesAfterStart: 0 },
        { dir: 'outgoing', text: 'うれしいお言葉をありがとうございます。またのご来店をお待ちしております。', minutesAfterStart: 30 },
      ],
    },
    {
      friend: 8, status: 'in_progress', operator: 'op-2', daysAgo: 2,
      msgs: [
        { dir: 'incoming', text: '予約の時間を 1 時間遅らせたいです。', minutesAfterStart: 0 },
        { dir: 'outgoing', text: '承知しました。変更できるか確認してご連絡します。', minutesAfterStart: 8 },
      ],
      notes: '変更の可否を確認する',
    },
  ];
  let messageNo = 0;
  for (const [t, thread] of threads.entries()) {
    const friendId = friendIds[thread.friend]!;
    const start = jst(thread.daysAgo, 10 + t, 5);
    let lastAt = start;
    for (const m of thread.msgs) {
      const at = toJstFrom(start, m.minutesAfterStart);
      lastAt = at;
      await db.insert(schema.messagesLog).values({
        id: `ml-${String(++messageNo).padStart(4, '0')}`,
        friendId,
        direction: m.dir,
        messageType: 'text',
        content: m.text,
        deliveryType: m.dir === 'outgoing' ? 'push' : null,
        source: m.dir === 'outgoing' ? 'manual' : null,
        lineAccountId: accountId,
        createdAt: at,
      });
    }
    await db.insert(schema.chats).values({
      id: `chat-${t + 1}`,
      friendId,
      operatorId: thread.operator,
      status: thread.status,
      notes: thread.notes ?? null,
      lastMessageAt: lastAt,
      createdAt: start,
      updatedAt: lastAt,
      lineAccountId: accountId,
    });
  }

  // ── テンプレート ───────────────────────────────────────────────
  await each(
    [
      { id: 'tpl-welcome', name: '友だち追加のごあいさつ', category: 'あいさつ', content: 'ご登録ありがとうございます。ご予約やご相談は、このトークからお気軽にどうぞ。' },
      { id: 'tpl-reserve', name: '予約確定のお知らせ', category: '予約', content: 'ご予約を承りました。ご来店をお待ちしております。変更は前日までにご連絡ください。' },
      { id: 'tpl-thanks', name: '来店のお礼', category: 'フォロー', content: '本日はご来店ありがとうございました。仕上がりで気になる点があれば、いつでもご連絡ください。' },
      { id: 'tpl-campaign', name: '冬のキャンペーン', category: 'キャンペーン', content: '12 月限定、カラーとトリートメントのセットが 10% オフ。ご予約はトークからどうぞ。' },
    ],
    (r) => db.insert(schema.templates).values({ id: r.id, name: r.name, category: r.category, messageType: 'text', messageContent: r.content, createdAt: jst(50), updatedAt: jst(50) }),
  );
  await each(
    [
      { id: 'mt-intro', name: '流入経路のごあいさつ', content: 'ご登録ありがとうございます。初回限定のクーポンをお送りします。' },
      { id: 'mt-reward', name: 'リンクを開いたお礼', content: 'ご覧いただきありがとうございます。ご不明な点はお気軽にどうぞ。' },
    ],
    (r) => db.insert(schema.messageTemplates).values({ id: r.id, name: r.name, messageType: 'text', messageContent: r.content, createdAt: utc(50), updatedAt: utc(50) }),
  );

  // ── シナリオ配信 ───────────────────────────────────────────────
  await each(
    [
      { id: 'sc-welcome', name: '友だち追加ウェルカム', description: '登録直後から 3 日間で、お店の紹介と初回の案内を送る', triggerType: 'friend_add' as const, triggerTagId: null },
      { id: 'sc-followup', name: '来店後フォロー', description: '「来店済み」のタグが付いたら、お礼と次回のご案内を送る', triggerType: 'tag_added' as const, triggerTagId: 'tag-visited' },
      { id: 'sc-campaign', name: '冬のキャンペーン案内', description: '担当者が手動で登録した人に、キャンペーンを案内する', triggerType: 'manual' as const, triggerTagId: null },
    ],
    (r) => db.insert(schema.scenarios).values({ ...r, isActive: 1, deliveryMode: 'relative', createdAt: jst(45), updatedAt: jst(45), lineAccountId: accountId }),
  );
  await each(
    [
      { id: 'ss-1', scenarioId: 'sc-welcome', order: 0, delay: 0, text: 'ご登録ありがとうございます。サンプル美容室です。お店の雰囲気やメニューをこれからご紹介します。', tag: null },
      { id: 'ss-2', scenarioId: 'sc-welcome', order: 1, delay: 1440, text: '人気のメニューは、カットとカラーのセットです。ご予約はトークから受け付けています。', tag: null },
      { id: 'ss-3', scenarioId: 'sc-welcome', order: 2, delay: 4320, text: '初回の方限定で、トリートメントを無料でお付けします。ご予約のときにお伝えください。', tag: 'tag-campaign' },
      { id: 'ss-4', scenarioId: 'sc-followup', order: 0, delay: 1440, text: '先日はご来店ありがとうございました。仕上がりはいかがですか？', tag: null },
      { id: 'ss-5', scenarioId: 'sc-followup', order: 1, delay: 20160, text: '次回のご予約はお決まりですか？ 髪の状態に合わせて、おすすめのメニューをご案内します。', tag: null },
      { id: 'ss-6', scenarioId: 'sc-campaign', order: 0, delay: 0, text: '12 月限定、カラーとトリートメントのセットが 10% オフです。', tag: null },
      { id: 'ss-7', scenarioId: 'sc-campaign', order: 1, delay: 2880, text: 'キャンペーンの予約枠が少なくなってきました。ご希望の方はお早めにどうぞ。', tag: null },
    ],
    (r) =>
      db.insert(schema.scenarioSteps).values({
        id: r.id,
        scenarioId: r.scenarioId,
        stepOrder: r.order,
        delayMinutes: r.delay,
        messageType: 'text',
        messageContent: r.text,
        onReachTagId: r.tag,
        createdAt: jst(45),
      }),
  );
  await each(
    [
      { id: 'fs-1', friendId: friendIds[37]!, scenarioId: 'sc-welcome', step: 0, status: 'active' as const, next: jst(-1, 12) },
      { id: 'fs-2', friendId: friendIds[36]!, scenarioId: 'sc-welcome', step: 0, status: 'active' as const, next: jst(-1, 9) },
      { id: 'fs-3', friendId: friendIds[34]!, scenarioId: 'sc-welcome', step: 1, status: 'active' as const, next: jst(-1, 10) },
      { id: 'fs-4', friendId: friendIds[20]!, scenarioId: 'sc-welcome', step: 2, status: 'completed' as const, next: null },
      { id: 'fs-5', friendId: friendIds[22]!, scenarioId: 'sc-followup', step: 1, status: 'completed' as const, next: null },
      { id: 'fs-6', friendId: friendIds[15]!, scenarioId: 'sc-followup', step: 0, status: 'active' as const, next: jst(-3, 12) },
    ],
    (r) =>
      db.insert(schema.friendScenarios).values({
        id: r.id,
        friendId: r.friendId,
        scenarioId: r.scenarioId,
        currentStepOrder: r.step,
        status: r.status,
        startedAt: jst(10),
        nextDeliveryAt: r.next,
        updatedAt: jst(1),
      }),
  );

  // ── 一斉配信 ───────────────────────────────────────────────────
  await each(
    [
      { id: 'bc-draft', title: '年末年始の営業日のお知らせ', text: '年末は 12/30 まで、年始は 1/5 から営業します。', status: 'draft' as const, scheduledAt: null, sentAt: null, total: 0, success: 0, target: 'all' as const, tag: null, created: utc(2) },
      { id: 'bc-sched', title: '冬のキャンペーン告知', text: '12 月限定、カラーとトリートメントのセットが 10% オフ。ご予約はトークからどうぞ。', status: 'scheduled' as const, scheduledAt: '2026-12-01T10:00:00.000+09:00', sentAt: null, total: 37, success: 0, target: 'all' as const, tag: null, created: utc(4) },
      { id: 'bc-sched2', title: '常連のお客さま向け 先行案内', text: '常連のお客さまに、年末の予約枠を先にご案内します。', status: 'scheduled' as const, scheduledAt: '2026-12-03T12:00:00.000+09:00', sentAt: null, total: 14, success: 0, target: 'tag' as const, tag: 'tag-regular', created: utc(3) },
      { id: 'bc-sent1', title: '11 月のおすすめメニュー', text: '11 月は、乾燥しやすい季節に合わせたトリートメントがおすすめです。', status: 'sent' as const, scheduledAt: '2026-11-10T10:00:00.000+09:00', sentAt: '2026-11-10T10:00:12.000+09:00', total: 34, success: 34, target: 'all' as const, tag: null, created: utc(20) },
      { id: 'bc-sent2', title: 'カラー希望の方へ 秋色のご案内', text: '秋のカラーの見本をご用意しました。ご相談はトークからどうぞ。', status: 'sent' as const, scheduledAt: '2026-11-20T18:00:00.000+09:00', sentAt: '2026-11-20T18:00:08.000+09:00', total: 13, success: 13, target: 'tag' as const, tag: 'tag-color', created: utc(9) },
    ],
    (r) =>
      db.insert(schema.broadcasts).values({
        id: r.id,
        title: r.title,
        messageType: 'text',
        messageContent: r.text,
        targetType: r.target,
        targetTagId: r.tag,
        status: r.status,
        scheduledAt: r.scheduledAt,
        sentAt: r.sentAt,
        totalCount: r.total,
        successCount: r.success,
        createdAt: r.created,
        lineAccountId: accountId,
        trackLinks: 1,
      }),
  );

  // ── リマインダ ─────────────────────────────────────────────────
  await each(
    [
      { id: 'rm-reserve', name: 'ご来店前のリマインド', description: '予約日の前日と当日の朝に送る' },
      { id: 'rm-cycle', name: '次回来店のおすすめ', description: '前回のご来店から 6 週間後に送る' },
    ],
    (r) => db.insert(schema.reminders).values({ ...r, isActive: 1, createdAt: jst(40), updatedAt: jst(40), lineAccountId: accountId }),
  );
  await each(
    [
      { id: 'rs-1', reminderId: 'rm-reserve', offset: -1440, text: '明日のご来店をお待ちしております。変更がある場合は、このトークでお知らせください。' },
      { id: 'rs-2', reminderId: 'rm-reserve', offset: -180, text: '本日 {{time}} のご予約です。お気をつけてお越しください。' },
      { id: 'rs-3', reminderId: 'rm-cycle', offset: 0, text: '前回のご来店から 6 週間がたちました。そろそろメンテナンスはいかがですか？' },
    ],
    (r) => db.insert(schema.reminderSteps).values({ id: r.id, reminderId: r.reminderId, offsetMinutes: r.offset, messageType: 'text', messageContent: r.text, createdAt: jst(40) }),
  );
  await each(
    [
      { id: 'fr-r1', friendId: friendIds[38]!, reminderId: 'rm-reserve', date: '2026-12-02', status: 'active' as const },
      { id: 'fr-r2', friendId: friendIds[30]!, reminderId: 'rm-reserve', date: '2026-12-05', status: 'active' as const },
      { id: 'fr-r3', friendId: friendIds[15]!, reminderId: 'rm-cycle', date: '2026-12-20', status: 'active' as const },
      { id: 'fr-r4', friendId: friendIds[22]!, reminderId: 'rm-reserve', date: '2026-11-20', status: 'completed' as const },
    ],
    (r) => db.insert(schema.friendReminders).values({ id: r.id, friendId: r.friendId, reminderId: r.reminderId, targetDate: r.date, status: r.status, createdAt: jst(14), updatedAt: jst(14) }),
  );

  // ── 予約管理（メニュー、スタッフ、予約）───────────────────────────
  await each(
    [
      { id: 'menu-cut', name: 'カット', category: 'ヘア', minutes: 60, buffer: 15, price: 5500, order: 0, tag: 'tag-cut' },
      { id: 'menu-color', name: 'カラー', category: 'ヘア', minutes: 90, buffer: 15, price: 7700, order: 1, tag: 'tag-color' },
      { id: 'menu-cutcolor', name: 'カット＋カラー', category: 'ヘア', minutes: 120, buffer: 15, price: 12100, order: 2, tag: null },
      { id: 'menu-treat', name: 'トリートメント', category: 'ケア', minutes: 45, buffer: 10, price: 4400, order: 3, tag: null },
    ],
    (r) =>
      db.insert(schema.menus).values({
        id: r.id,
        lineAccountId: accountId,
        name: r.name,
        categoryLabel: r.category,
        description: `${r.name}のメニューです（見本）。`,
        durationMinutes: r.minutes,
        bufferAfterMinutes: r.buffer,
        basePrice: r.price,
        sortOrder: r.order,
        isActive: 1,
        autoTagId: r.tag,
        createdAt: jst(55),
        updatedAt: jst(55),
      }),
  );
  const staffDefs = [
    { id: 'stf-1', name: '佐々木 あおい', role: 'スタイリスト', bio: '見本のプロフィールです。' },
    { id: 'stf-2', name: '岡田 りく', role: 'スタイリスト', bio: '見本のプロフィールです。' },
    { id: 'stf-3', name: '井上 ひなた', role: 'アシスタント', bio: '見本のプロフィールです。' },
  ];
  for (const [i, s] of staffDefs.entries()) {
    await db.insert(schema.staff).values({
      id: s.id,
      lineAccountId: accountId,
      name: s.name,
      displayName: s.name.split(' ')[0]!,
      role: s.role,
      bio: s.bio,
      sortOrder: i,
      isDesignationOptional: i === 2 ? 1 : 0,
      isActive: 1,
      createdAt: jst(55),
      updatedAt: jst(55),
    });
    for (const menuId of ['menu-cut', 'menu-color', 'menu-cutcolor', 'menu-treat']) {
      if (i === 2 && menuId !== 'menu-treat') continue;
      await db.insert(schema.staffMenus).values({ staffId: s.id, menuId, isOffered: 1 });
    }
    for (const weekday of [0, 1, 3, 4, 5, 6]) {
      await db.insert(schema.staffAvailabilityRules).values({
        id: `avail-${s.id}-${weekday}`,
        staffId: s.id,
        weekday,
        startTime: '10:00',
        endTime: weekday === 0 || weekday === 6 ? '18:00' : '20:00',
        isActive: 1,
        createdAt: jst(55),
        updatedAt: jst(55),
      });
    }
  }
  const bookingDefs: Array<{ friend: number; staffId: string; menuId: string; status: 'requested' | 'confirmed' | 'completed' | 'cancelled' | 'no_show'; daysAgo: number; hour: number; minute?: number; note?: string }> = [
    { friend: 38, staffId: 'stf-1', menuId: 'menu-cut', status: 'requested', daysAgo: -1, hour: 14, note: '前髪も整えたいです' },
    { friend: 36, staffId: 'stf-2', menuId: 'menu-color', status: 'requested', daysAgo: -2, hour: 11 },
    { friend: 30, staffId: 'stf-1', menuId: 'menu-color', status: 'confirmed', daysAgo: -7, hour: 13, note: 'ブラウン系希望' },
    { friend: 8, staffId: 'stf-2', menuId: 'menu-cutcolor', status: 'confirmed', daysAgo: -4, hour: 15 },
    { friend: 20, staffId: 'stf-3', menuId: 'menu-treat', status: 'confirmed', daysAgo: -5, hour: 16, minute: 30 },
    { friend: 22, staffId: 'stf-1', menuId: 'menu-cut', status: 'completed', daysAgo: 7, hour: 11 },
    { friend: 15, staffId: 'stf-2', menuId: 'menu-cutcolor', status: 'completed', daysAgo: 10, hour: 14 },
    { friend: 11, staffId: 'stf-1', menuId: 'menu-treat', status: 'completed', daysAgo: 14, hour: 17 },
    { friend: 27, staffId: 'stf-2', menuId: 'menu-cut', status: 'cancelled', daysAgo: 5, hour: 10, minute: 30 },
    { friend: 3, staffId: 'stf-1', menuId: 'menu-color', status: 'no_show', daysAgo: 12, hour: 15 },
  ];
  const menuById: Record<string, { minutes: number; buffer: number; price: number }> = {
    'menu-cut': { minutes: 60, buffer: 15, price: 5500 },
    'menu-color': { minutes: 90, buffer: 15, price: 7700 },
    'menu-cutcolor': { minutes: 120, buffer: 15, price: 12100 },
    'menu-treat': { minutes: 45, buffer: 10, price: 4400 },
  };
  for (const [i, b] of bookingDefs.entries()) {
    const m = menuById[b.menuId]!;
    const startsAt = slot(b.daysAgo, b.hour, b.minute ?? 0);
    const decided = b.status !== 'requested';
    await db.insert(schema.bookings).values({
      id: `bk-${String(i + 1).padStart(3, '0')}`,
      lineAccountId: accountId,
      friendId: friendIds[b.friend]!,
      staffId: b.staffId,
      menuId: b.menuId,
      startsAt,
      endsAt: addMinutes(startsAt, m.minutes),
      blockEndsAt: addMinutes(startsAt, m.minutes + m.buffer),
      status: b.status,
      customerNote: b.note ?? null,
      priceAtBooking: m.price,
      requestedAt: addMinutes(startsAt, -60 * 24 * 3),
      decidedAt: decided ? addMinutes(startsAt, -60 * 24 * 2) : null,
      decidedByStaffId: decided ? 'stf-1' : null,
      createdAt: jst(Math.max(b.daysAgo, 0) + 3),
      updatedAt: jst(Math.max(b.daysAgo, 0) + 2),
    });
  }

  // ── フォームと回答 ───────────────────────────────────────────────
  await each(
    [
      {
        id: 'form-inquiry',
        name: 'お問い合わせ',
        description: 'メニューや料金についてのご質問を受け付けます。',
        fields: [
          { name: 'name', label: 'お名前', type: 'text', required: true },
          { name: 'topic', label: 'ご用件', type: 'select', required: true, options: ['メニューについて', '料金について', 'ご予約について', 'その他'] },
          { name: 'message', label: 'ご質問の内容', type: 'textarea', required: false },
        ],
        count: 5,
      },
      {
        id: 'form-survey',
        name: '来店アンケート',
        description: 'ご来店後の感想をお聞かせください。',
        fields: [
          { name: 'rating', label: '満足度', type: 'select', required: true, options: ['5', '4', '3', '2', '1'] },
          { name: 'menu', label: 'ご利用のメニュー', type: 'select', required: false, options: ['カット', 'カラー', 'トリートメント'] },
          { name: 'comment', label: 'ご感想', type: 'textarea', required: false },
        ],
        count: 4,
      },
    ],
    (r) =>
      db.insert(schema.forms).values({
        id: r.id,
        name: r.name,
        description: r.description,
        fields: JSON.stringify(r.fields),
        saveToMetadata: 1,
        isActive: 1,
        submitCount: r.count,
        createdAt: utc(40),
        updatedAt: utc(40),
      }),
  );
  const submissions: Array<{ id: string; formId: string; friend: number; daysAgo: number; data: Record<string, string> }> = [
    { id: 'sub-1', formId: 'form-inquiry', friend: 38, daysAgo: 0, data: { name: friendNames[38]!, topic: 'ご予約について', message: '土曜日の午後に空きはありますか？' } },
    { id: 'sub-2', formId: 'form-inquiry', friend: 30, daysAgo: 2, data: { name: friendNames[30]!, topic: 'メニューについて', message: 'カラーは髪へのダメージが少ないものがありますか？' } },
    { id: 'sub-3', formId: 'form-inquiry', friend: 25, daysAgo: 5, data: { name: friendNames[25]!, topic: '料金について', message: 'ロングの追加料金を教えてください。' } },
    { id: 'sub-4', formId: 'form-inquiry', friend: 18, daysAgo: 9, data: { name: friendNames[18]!, topic: 'その他', message: '駐車場はありますか？' } },
    { id: 'sub-5', formId: 'form-inquiry', friend: 9, daysAgo: 16, data: { name: friendNames[9]!, topic: 'ご予約について', message: '2 名で同じ時間に予約できますか？' } },
    { id: 'sub-6', formId: 'form-survey', friend: 22, daysAgo: 6, data: { rating: '5', menu: 'カット', comment: '希望どおりの仕上がりでした。' } },
    { id: 'sub-7', formId: 'form-survey', friend: 15, daysAgo: 9, data: { rating: '5', menu: 'カラー', comment: '色味の相談にていねいに乗ってもらえました。' } },
    { id: 'sub-8', formId: 'form-survey', friend: 11, daysAgo: 13, data: { rating: '4', menu: 'トリートメント', comment: '待ち時間が少し長かったです。' } },
    { id: 'sub-9', formId: 'form-survey', friend: 4, daysAgo: 20, data: { rating: '4', menu: 'カット', comment: '' } },
  ];
  await each(submissions, (r) =>
    db.insert(schema.formSubmissions).values({ id: r.id, formId: r.formId, friendId: friendIds[r.friend]!, data: JSON.stringify(r.data), createdAt: utc(r.daysAgo, 5 + (r.friend % 10)) }),
  );

  // ── 自動応答、スコアリング、通知、流入経路 ────────────────────────
  await each(
    [
      { id: 'ar-1', keyword: '営業時間', match: 'contains' as const, text: '営業時間は 10:00 から 20:00 です（土日は 18:00 まで）。火曜日は定休日です。' },
      { id: 'ar-2', keyword: '予約', match: 'contains' as const, text: 'ご予約はトーク画面のメニューから受け付けています。' },
      { id: 'ar-3', keyword: 'クーポン', match: 'exact' as const, text: '初回限定のクーポンは、ご来店時にこの画面をお見せください。' },
    ],
    (r) => db.insert(schema.autoReplies).values({ id: r.id, keyword: r.keyword, matchType: r.match, responseType: 'text', responseContent: r.text, lineAccountId: accountId, isActive: 1, createdAt: jst(35) }),
  );
  await each(
    [
      { id: 'sr-1', name: 'メッセージを送った', eventType: 'message_received', value: 1 },
      { id: 'sr-2', name: 'フォームに回答した', eventType: 'form_submit', value: 10 },
      { id: 'sr-3', name: 'リンクを開いた', eventType: 'url_click', value: 5 },
    ],
    (r) => db.insert(schema.scoringRules).values({ id: r.id, name: r.name, eventType: r.eventType, scoreValue: r.value, isActive: 1, createdAt: jst(35), updatedAt: jst(35) }),
  );
  await each(
    [
      { id: 'fsc-1', friend: 38, rule: 'sr-1', change: 1, reason: 'メッセージを送った', daysAgo: 0 },
      { id: 'fsc-2', friend: 30, rule: 'sr-2', change: 10, reason: 'フォームに回答した', daysAgo: 2 },
      { id: 'fsc-3', friend: 22, rule: 'sr-3', change: 5, reason: 'リンクを開いた', daysAgo: 3 },
    ],
    (r) => db.insert(schema.friendScores).values({ id: r.id, friendId: friendIds[r.friend]!, scoringRuleId: r.rule, scoreChange: r.change, reason: r.reason, createdAt: jst(r.daysAgo) }),
  );
  await db.insert(schema.notificationRules).values({
    id: 'nr-1',
    name: '新しい予約の申込',
    eventType: 'booking_requested',
    conditions: '{}',
    channels: '["webhook"]',
    isActive: 1,
    createdAt: jst(30),
    updatedAt: jst(30),
    lineAccountId: accountId,
  });
  await each(
    [
      { id: 'nt-1', title: '予約の申込があります', body: `${friendNames[38]}さんから、カットの予約の申込がありました。`, status: 'sent' as const, daysAgo: 0 },
      { id: 'nt-2', title: 'フォームの回答があります', body: `${friendNames[38]}さんが「お問い合わせ」に回答しました。`, status: 'sent' as const, daysAgo: 0 },
      { id: 'nt-3', title: '予約の申込があります', body: `${friendNames[36]}さんから、カラーの予約の申込がありました。`, status: 'sent' as const, daysAgo: 1 },
    ],
    (r) =>
      db.insert(schema.notifications).values({ id: r.id, ruleId: 'nr-1', eventType: 'booking_requested', title: r.title, body: r.body, channel: 'webhook', status: r.status, createdAt: jst(r.daysAgo, 11), lineAccountId: accountId }),
  );
  await each(
    [
      { id: 'er-1', refCode: 'instagram', name: 'Instagram のプロフィール', tag: 'tag-new' },
      { id: 'er-2', refCode: 'flyer', name: '店頭のチラシ', tag: 'tag-campaign' },
    ],
    (r) => db.insert(schema.entryRoutes).values({ id: r.id, refCode: r.refCode, name: r.name, tagId: r.tag, scenarioId: 'sc-welcome', isActive: 1, createdAt: utc(40), updatedAt: utc(40) }),
  );
});

function toJstFrom(startJst: string, minutes: number): string {
  const at = new Date(Date.parse(startJst) + minutes * MIN + 9 * 60 * MIN);
  return at.toISOString().slice(0, -1) + '+09:00';
}
