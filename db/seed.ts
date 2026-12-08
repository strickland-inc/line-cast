import { defineSeed } from 'void/seed';

const BASE = Date.UTC(2026, 11, 11, 3, 0, 0);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

function jst(daysAgo: number, hour = 12, minute = 0): string {
  const day = new Date(BASE - daysAgo * DAY + 9 * 60 * MIN);
  const ymd = day.toISOString().slice(0, 10);
  return `${ymd}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000+09:00`;
}
function utc(daysAgo: number, hour = 3, minute = 0): string {
  const day = new Date(BASE - daysAgo * DAY);
  return `${day.toISOString().slice(0, 10)} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}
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
const rand = mulberry32(20261211);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
const hex = (length: number): string => Array.from({ length }, () => Math.floor(rand() * 16).toString(16)).join('');

async function each<T>(rows: readonly T[], insert: (row: T) => Promise<unknown>): Promise<void> {
  for (const row of rows) await insert(row);
}

const FAMILY = ['山田', '佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '中村', '小林', '加藤', '吉田', '山本'] as const;
const GIVEN = ['花子', '太郎', '美咲', '健太', '結衣', '大輔', '愛', '翔太', '真由', '拓也', '彩', '直樹', '菜々子', '悠斗'] as const;

export default defineSeed<typeof import('./schema')>(async ({ db, schema }) => {
  const accountId = 'acc-demo-0001';

  await db.insert(schema.lineAccounts).values({
    id: accountId,
    channelId: '1234567890',
    name: '本町ホーム 公式アカウント（架空）',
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

  const tagDefs = [
    { id: 'tag-new', name: '新規', color: '#2563EB' },
    { id: 'tag-regular', name: 'OB施主', color: '#16A34A' },
    { id: 'tag-visited', name: '見学会参加', color: '#9333EA' },
    { id: 'tag-campaign', name: '資料請求', color: '#EA580C' },
    { id: 'tag-cut', name: '新築検討', color: '#0891B2' },
    { id: 'tag-color', name: 'リフォーム検討', color: '#DB2777' },
    { id: 'tag-vip', name: '商談中', color: '#CA8A04' },
    { id: 'tag-dm', name: 'DM不要', color: '#64748B' },
  ];
  await each(tagDefs, (t) => db.insert(schema.tags).values({ ...t, createdAt: jst(58) }));

  const friendIds: string[] = [];
  const friendNames: string[] = [];
  const usedNames = new Set<string>();
  for (let i = 0; i < 40; i++) {
    let name = '';
    do name = `${pick(FAMILY)} ${pick(GIVEN)}`;
    while (usedNames.has(name));
    usedNames.add(name);
    const id = `fr-${String(i + 1).padStart(3, '0')}`;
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
      metadata: JSON.stringify(i % 4 === 0 ? { 検討内容: pick(['新築', 'リフォーム', '外構・雪対策']), 家族の人数: String(2 + (i % 4)) } : {}),
      lineAccountId: accountId,
    });
  }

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

  type Msg = { dir: 'incoming' | 'outgoing'; text: string; minutesAfterStart: number };
  const threads: Array<{ friend: number; status: 'unread' | 'in_progress' | 'resolved'; operator: string | null; daysAgo: number; msgs: Msg[]; notes?: string }> = [
    {
      friend: 38, status: 'unread', operator: null, daysAgo: 0,
      msgs: [
        { dir: 'incoming', text: 'はじめまして。今週末の完成見学会に家族4人で伺いたいのですが、予約は必要ですか？', minutesAfterStart: 0 },
      ],
    },
    {
      friend: 36, status: 'unread', operator: null, daysAgo: 0,
      msgs: [
        { dir: 'outgoing', text: 'ご登録ありがとうございます。ご不明な点があればお気軽にメッセージください。', minutesAfterStart: 0 },
        { dir: 'incoming', text: '築30年の家の断熱リフォームも相談できますか？冬の寒さがつらくて。', minutesAfterStart: 95 },
      ],
    },
    {
      friend: 30, status: 'in_progress', operator: 'op-1', daysAgo: 1,
      msgs: [
        { dir: 'incoming', text: '土地はもう決まっています。雪の多い地域なので、屋根の形で迷っています。', minutesAfterStart: 0 },
        { dir: 'outgoing', text: 'ありがとうございます。落雪の向きや駐車場の位置で向く形が変わります。土地の図面があればお送りください。', minutesAfterStart: 12 },
        { dir: 'incoming', text: '図面を送ります。無落雪屋根も気になっています。', minutesAfterStart: 40 },
        { dir: 'outgoing', text: '拝見しました。無落雪屋根と片流れの両方で、費用の違いを次回の打ち合わせでご説明します。', minutesAfterStart: 55 },
      ],
      notes: '新築。屋根の形を比較中（無落雪と片流れ）',
    },
    {
      friend: 22, status: 'resolved', operator: 'op-2', daysAgo: 3,
      msgs: [
        { dir: 'incoming', text: '年末年始のお休みを教えてください。', minutesAfterStart: 0 },
        { dir: 'outgoing', text: '12/28 から 1/4 までお休みです。水曜日は定休日です。', minutesAfterStart: 18 },
        { dir: 'incoming', text: 'わかりました、ありがとうございます！', minutesAfterStart: 25 },
      ],
    },
    {
      friend: 15, status: 'resolved', operator: 'op-1', daysAgo: 6,
      msgs: [
        { dir: 'incoming', text: '引き渡しから1年たちました。床暖房のおかげで今年の冬も快適です。', minutesAfterStart: 0 },
        { dir: 'outgoing', text: 'うれしいお便りをありがとうございます。来月の1年点検で伺います。', minutesAfterStart: 30 },
      ],
    },
    {
      friend: 8, status: 'in_progress', operator: 'op-2', daysAgo: 2,
      msgs: [
        { dir: 'incoming', text: '大雪の予報なので、土曜の現地調査を別の日にできますか？', minutesAfterStart: 0 },
        { dir: 'outgoing', text: '承知しました。現場の担当と日程を確認してご連絡します。', minutesAfterStart: 8 },
      ],
      notes: '現地調査の日程変更。担当に確認する',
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

  await each(
    [
      { id: 'tpl-welcome', name: '友だち追加のごあいさつ', category: 'あいさつ', content: 'ご登録ありがとうございます。家づくりやリフォームのご相談は、このトークからお気軽にどうぞ。' },
      { id: 'tpl-reserve', name: '見学・相談の予約確定', category: '予約', content: 'ご予約を承りました。当日お待ちしております。雪の日は無理をせず、前日までにご連絡ください。' },
      { id: 'tpl-thanks', name: '見学会のお礼', category: 'フォロー', content: '本日は見学会にお越しいただきありがとうございました。気になった点があれば、いつでもご連絡ください。' },
      { id: 'tpl-campaign', name: '冬の完成見学会', category: '見学会', content: '冬こそ断熱の違いがわかります。12 月の完成見学会のご予約はトークからどうぞ。' },
    ],
    (r) => db.insert(schema.templates).values({ id: r.id, name: r.name, category: r.category, messageType: 'text', messageContent: r.content, createdAt: jst(50), updatedAt: jst(50) }),
  );
  await each(
    [
      { id: 'mt-intro', name: '流入経路のごあいさつ', content: 'ご登録ありがとうございます。施工事例集（PDF）をお送りします。' },
      { id: 'mt-reward', name: 'リンクを開いたお礼', content: 'ご覧いただきありがとうございます。ご不明な点はお気軽にどうぞ。' },
    ],
    (r) => db.insert(schema.messageTemplates).values({ id: r.id, name: r.name, messageType: 'text', messageContent: r.content, createdAt: utc(50), updatedAt: utc(50) }),
  );

  await each(
    [
      { id: 'sc-welcome', name: '友だち追加ウェルカム', description: '登録直後から 3 日間で、会社の紹介と施工事例、見学会を案内する', triggerType: 'friend_add' as const, triggerTagId: null },
      { id: 'sc-followup', name: '見学会のあとのフォロー', description: '「見学会参加」のタグが付いたら、お礼と資金計画の相談を案内する', triggerType: 'tag_added' as const, triggerTagId: 'tag-visited' },
      { id: 'sc-campaign', name: '冬の完成見学会の案内', description: '担当者が手動で登録した人に、冬の完成見学会を案内する', triggerType: 'manual' as const, triggerTagId: null },
    ],
    (r) => db.insert(schema.scenarios).values({ ...r, isActive: 1, deliveryMode: 'relative', createdAt: jst(45), updatedAt: jst(45), lineAccountId: accountId }),
  );
  await each(
    [
      { id: 'ss-1', scenarioId: 'sc-welcome', order: 0, delay: 0, text: 'ご登録ありがとうございます。新潟市の工務店、本町ホームです。雪国で暖かく暮らせる家づくりをご紹介していきます。', tag: null },
      { id: 'ss-2', scenarioId: 'sc-welcome', order: 1, delay: 1440, text: '最近お引き渡しした施工事例です。無落雪屋根と床暖房で、冬も家じゅうが暖かいお住まいになりました。', tag: null },
      { id: 'ss-3', scenarioId: 'sc-welcome', order: 2, delay: 4320, text: '実際の暖かさは、見学会で体感していただくのがいちばんです。ご予約はこのトークから受け付けています。', tag: 'tag-campaign' },
      { id: 'ss-4', scenarioId: 'sc-followup', order: 0, delay: 1440, text: '先日は見学会にお越しいただきありがとうございました。気になった点はありましたか？', tag: null },
      { id: 'ss-5', scenarioId: 'sc-followup', order: 1, delay: 20160, text: '住宅ローンや補助金のことも、資金計画の相談会でお答えしています。ご希望の日時をお知らせください。', tag: null },
      { id: 'ss-6', scenarioId: 'sc-campaign', order: 0, delay: 0, text: '12 月の週末に、冬の完成見学会を開きます。断熱の違いを体感してください。', tag: null },
      { id: 'ss-7', scenarioId: 'sc-campaign', order: 1, delay: 2880, text: '見学会の予約枠が少なくなってきました。ご希望の方はお早めにどうぞ。', tag: null },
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

  await each(
    [
      { id: 'bc-draft', title: '年末年始の休業のお知らせ', text: '12/28 から 1/4 までお休みをいただきます。急ぎの修理のご連絡は、このトークへどうぞ。', status: 'draft' as const, scheduledAt: null, sentAt: null, total: 0, success: 0, target: 'all' as const, tag: null, created: utc(2) },
      { id: 'bc-sched', title: '冬の完成見学会のご案内', text: '冬こそ断熱の違いがわかります。12/19・12/20 に完成見学会を開きます。ご予約はトークからどうぞ。', status: 'scheduled' as const, scheduledAt: '2026-12-13T10:00:00.000+09:00', sentAt: null, total: 37, success: 0, target: 'all' as const, tag: null, created: utc(4) },
      { id: 'bc-sched2', title: 'OB施主さま向け 雪の季節の点検のご案内', text: 'お住まいの雪止めや給湯器の無料点検を受け付けています。', status: 'scheduled' as const, scheduledAt: '2026-12-15T12:00:00.000+09:00', sentAt: null, total: 14, success: 0, target: 'tag' as const, tag: 'tag-regular', created: utc(3) },
      { id: 'bc-sent1', title: '11 月の施工事例のご紹介', text: '平屋の新築事例を公開しました。雪下ろしのいらない屋根の工夫をご覧ください。', status: 'sent' as const, scheduledAt: '2026-11-25T10:00:00.000+09:00', sentAt: '2026-11-25T10:00:12.000+09:00', total: 34, success: 34, target: 'all' as const, tag: null, created: utc(20) },
      { id: 'bc-sent2', title: 'リフォームをご検討の方へ 断熱改修の補助金', text: '窓や断熱の改修に使える補助金の受付が続いています。対象になるかはトークでご相談ください。', status: 'sent' as const, scheduledAt: '2026-12-05T18:00:00.000+09:00', sentAt: '2026-12-05T18:00:08.000+09:00', total: 13, success: 13, target: 'tag' as const, tag: 'tag-color', created: utc(9) },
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

  await each(
    [
      { id: 'rm-reserve', name: '見学・相談の前日リマインド', description: '予約日の前日と当日の朝に送る' },
      { id: 'rm-cycle', name: 'お引き渡し後の定期点検', description: '点検の予定日に案内を送る' },
    ],
    (r) => db.insert(schema.reminders).values({ ...r, isActive: 1, createdAt: jst(40), updatedAt: jst(40), lineAccountId: accountId }),
  );
  await each(
    [
      { id: 'rs-1', reminderId: 'rm-reserve', offset: -1440, text: '明日のご来場をお待ちしております。雪で来られない場合は、このトークでお知らせください。' },
      { id: 'rs-2', reminderId: 'rm-reserve', offset: -180, text: '本日 {{time}} のご予約です。路面が凍りやすいので、お気をつけてお越しください。' },
      { id: 'rs-3', reminderId: 'rm-cycle', offset: 0, text: 'お引き渡しから 1 年がたちました。定期点検の日程をご相談させてください。' },
    ],
    (r) => db.insert(schema.reminderSteps).values({ id: r.id, reminderId: r.reminderId, offsetMinutes: r.offset, messageType: 'text', messageContent: r.text, createdAt: jst(40) }),
  );
  await each(
    [
      { id: 'fr-r1', friendId: friendIds[38]!, reminderId: 'rm-reserve', date: '2026-12-13', status: 'active' as const },
      { id: 'fr-r2', friendId: friendIds[30]!, reminderId: 'rm-reserve', date: '2026-12-18', status: 'active' as const },
      { id: 'fr-r3', friendId: friendIds[15]!, reminderId: 'rm-cycle', date: '2027-01-15', status: 'active' as const },
      { id: 'fr-r4', friendId: friendIds[22]!, reminderId: 'rm-reserve', date: '2026-12-06', status: 'completed' as const },
    ],
    (r) => db.insert(schema.friendReminders).values({ id: r.id, friendId: r.friendId, reminderId: r.reminderId, targetDate: r.date, status: r.status, createdAt: jst(14), updatedAt: jst(14) }),
  );

  await each(
    [
      { id: 'menu-cut', name: 'モデルハウス見学', category: '新築', minutes: 60, buffer: 30, price: 0, order: 0, tag: 'tag-cut' },
      { id: 'menu-color', name: 'リフォームの現地調査', category: 'リフォーム', minutes: 90, buffer: 30, price: 0, order: 1, tag: 'tag-color' },
      { id: 'menu-cutcolor', name: '間取りの打ち合わせ', category: '新築', minutes: 120, buffer: 30, price: 0, order: 2, tag: null },
      { id: 'menu-treat', name: '資金計画・補助金の相談', category: '相談', minutes: 45, buffer: 15, price: 0, order: 3, tag: null },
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
    { id: 'stf-1', name: '佐々木 あおい', role: '設計', bio: '見本のプロフィールです。' },
    { id: 'stf-2', name: '岡田 りく', role: '営業', bio: '見本のプロフィールです。' },
    { id: 'stf-3', name: '井上 ひなた', role: '資金計画の相談', bio: '見本のプロフィールです。' },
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
    for (const weekday of [0, 1, 2, 4, 5, 6]) {
      await db.insert(schema.staffAvailabilityRules).values({
        id: `avail-${s.id}-${weekday}`,
        staffId: s.id,
        weekday,
        startTime: '09:00',
        endTime: '18:00',
        isActive: 1,
        createdAt: jst(55),
        updatedAt: jst(55),
      });
    }
  }
  const bookingDefs: Array<{ friend: number; staffId: string; menuId: string; status: 'requested' | 'confirmed' | 'completed' | 'cancelled' | 'no_show'; daysAgo: number; hour: number; minute?: number; note?: string }> = [
    { friend: 38, staffId: 'stf-1', menuId: 'menu-cut', status: 'requested', daysAgo: -1, hour: 14, note: '子ども2人を連れて行きます' },
    { friend: 36, staffId: 'stf-2', menuId: 'menu-color', status: 'requested', daysAgo: -2, hour: 11 },
    { friend: 30, staffId: 'stf-1', menuId: 'menu-color', status: 'confirmed', daysAgo: -7, hour: 13, note: '浴室と窓の断熱を相談したい' },
    { friend: 8, staffId: 'stf-2', menuId: 'menu-cutcolor', status: 'confirmed', daysAgo: -4, hour: 15 },
    { friend: 20, staffId: 'stf-3', menuId: 'menu-treat', status: 'confirmed', daysAgo: -5, hour: 16, minute: 30 },
    { friend: 22, staffId: 'stf-1', menuId: 'menu-cut', status: 'completed', daysAgo: 7, hour: 11 },
    { friend: 15, staffId: 'stf-2', menuId: 'menu-cutcolor', status: 'completed', daysAgo: 10, hour: 14 },
    { friend: 11, staffId: 'stf-1', menuId: 'menu-treat', status: 'completed', daysAgo: 14, hour: 17 },
    { friend: 27, staffId: 'stf-2', menuId: 'menu-cut', status: 'cancelled', daysAgo: 5, hour: 10, minute: 30 },
    { friend: 3, staffId: 'stf-1', menuId: 'menu-color', status: 'no_show', daysAgo: 12, hour: 15 },
  ];
  const menuById: Record<string, { minutes: number; buffer: number; price: number }> = {
    'menu-cut': { minutes: 60, buffer: 30, price: 0 },
    'menu-color': { minutes: 90, buffer: 30, price: 0 },
    'menu-cutcolor': { minutes: 120, buffer: 30, price: 0 },
    'menu-treat': { minutes: 45, buffer: 15, price: 0 },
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

  await each(
    [
      {
        id: 'form-inquiry',
        name: 'お問い合わせ',
        description: '新築やリフォームについてのご質問を受け付けます。',
        fields: [
          { name: 'name', label: 'お名前', type: 'text', required: true },
          { name: 'topic', label: 'ご用件', type: 'select', required: true, options: ['新築について', 'リフォームについて', '資金・補助金について', 'その他'] },
          { name: 'message', label: 'ご質問の内容', type: 'textarea', required: false },
        ],
        count: 5,
      },
      {
        id: 'form-survey',
        name: '見学会アンケート',
        description: '見学会の感想をお聞かせください。',
        fields: [
          { name: 'rating', label: '満足度', type: 'select', required: true, options: ['5', '4', '3', '2', '1'] },
          { name: 'menu', label: '参加した見学会', type: 'select', required: false, options: ['完成見学会', 'モデルハウス', '構造見学会'] },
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
    { id: 'sub-1', formId: 'form-inquiry', friend: 38, daysAgo: 0, data: { name: friendNames[38]!, topic: '新築について', message: '土地探しから相談できますか？' } },
    { id: 'sub-2', formId: 'form-inquiry', friend: 30, daysAgo: 2, data: { name: friendNames[30]!, topic: 'リフォームについて', message: '住みながら断熱工事はできますか？' } },
    { id: 'sub-3', formId: 'form-inquiry', friend: 25, daysAgo: 5, data: { name: friendNames[25]!, topic: '資金・補助金について', message: '新築で使える補助金を教えてください。' } },
    { id: 'sub-4', formId: 'form-inquiry', friend: 18, daysAgo: 9, data: { name: friendNames[18]!, topic: 'その他', message: 'モデルハウスに駐車場はありますか？' } },
    { id: 'sub-5', formId: 'form-inquiry', friend: 9, daysAgo: 16, data: { name: friendNames[9]!, topic: 'リフォームについて', message: '屋根の雪止めだけの工事もお願いできますか？' } },
    { id: 'sub-6', formId: 'form-survey', friend: 22, daysAgo: 6, data: { rating: '5', menu: '完成見学会', comment: '真冬でも足元が暖かくて驚きました。' } },
    { id: 'sub-7', formId: 'form-survey', friend: 15, daysAgo: 9, data: { rating: '5', menu: 'モデルハウス', comment: '資金計画まで丁寧に説明してもらえました。' } },
    { id: 'sub-8', formId: 'form-survey', friend: 11, daysAgo: 13, data: { rating: '4', menu: '構造見学会', comment: '駐車場がわかりにくかったです。' } },
    { id: 'sub-9', formId: 'form-survey', friend: 4, daysAgo: 20, data: { rating: '4', menu: '完成見学会', comment: '' } },
  ];
  await each(submissions, (r) =>
    db.insert(schema.formSubmissions).values({ id: r.id, formId: r.formId, friendId: friendIds[r.friend]!, data: JSON.stringify(r.data), createdAt: utc(r.daysAgo, 5 + (r.friend % 10)) }),
  );

  await each(
    [
      { id: 'ar-1', keyword: '営業時間', match: 'contains' as const, text: '営業時間は 9:00 から 18:00 です。水曜日は定休日です。' },
      { id: 'ar-2', keyword: '見学', match: 'contains' as const, text: '見学会とモデルハウスのご予約は、トーク画面のメニューから受け付けています。' },
      { id: 'ar-3', keyword: '資料', match: 'contains' as const, text: '施工事例集をお送りします。紙の資料をご希望の方は、ご住所をお知らせください。' },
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
      { id: 'nt-1', title: '予約の申込があります', body: `${friendNames[38]}さんから、モデルハウス見学の予約の申込がありました。`, status: 'sent' as const, daysAgo: 0 },
      { id: 'nt-2', title: 'フォームの回答があります', body: `${friendNames[38]}さんが「お問い合わせ」に回答しました。`, status: 'sent' as const, daysAgo: 0 },
      { id: 'nt-3', title: '予約の申込があります', body: `${friendNames[36]}さんから、リフォームの現地調査の申込がありました。`, status: 'sent' as const, daysAgo: 1 },
    ],
    (r) =>
      db.insert(schema.notifications).values({ id: r.id, ruleId: 'nr-1', eventType: 'booking_requested', title: r.title, body: r.body, channel: 'webhook', status: r.status, createdAt: jst(r.daysAgo, 11), lineAccountId: accountId }),
  );
  await each(
    [
      { id: 'er-1', refCode: 'instagram', name: 'Instagram のプロフィール', tag: 'tag-new' },
      { id: 'er-2', refCode: 'flyer', name: '新聞折込のチラシ', tag: 'tag-campaign' },
    ],
    (r) => db.insert(schema.entryRoutes).values({ id: r.id, refCode: r.refCode, name: r.name, tagId: r.tag, scenarioId: 'sc-welcome', isActive: 1, createdAt: utc(40), updatedAt: utc(40) }),
  );
});

function toJstFrom(startJst: string, minutes: number): string {
  const at = new Date(Date.parse(startJst) + minutes * MIN + 9 * 60 * MIN);
  return at.toISOString().slice(0, -1) + '+09:00';
}
