// `?page=form` の偽の API。`id=` で場面を選ぶ（それ以外の id は全項目のアンケート）。
//   mock-gate         X のゲート付き（2 ページ）。mock-gate-fail は送信時に webhookPassed:false
//   mock-consult      回答のあとに個別相談の予約。mock-consult-nocal は予約カレンダーの案内だけ
//   mock-simple       名前、メール、電話だけ（完了の画面まで）
//   mock-inactive     受付停止   mock-notfound  404   mock-reject  送信が 400
// X Harness は別の origin なので、この偽物の fetch は横取りできない。ゲートの webhookOrigin を同じ origin の
// 明らかに偽のパス（/liff-mock-x-harness）にして、その下に repliers と verify を置く。
// 本物では webhookOrigin は origin だけだが、画面は `${webhookOrigin}/api/engagement-gates/...` と連結するだけなので同じに動く。
import { fail, ok, type MockRoute } from '../types';

const XH_PREFIX = '/liff-mock-x-harness';

const SURVEY_FIELDS = [
  { name: 'name', label: 'お名前', type: 'text', required: true, placeholder: '山田 太郎' },
  { name: 'email', label: 'メールアドレス', type: 'email', required: false },
  { name: 'tel', label: '電話番号', type: 'tel', required: false },
  { name: 'age', label: '年齢', type: 'number', required: false },
  { name: 'birthday', label: '希望日', type: 'date', required: false },
  { name: 'plan', label: 'ご希望のプラン', type: 'select', required: true, options: ['ライト', 'スタンダード', 'プレミアム'] },
  { name: 'contact', label: '連絡方法', type: 'radio', required: true, options: ['LINE', 'メール', '電話'], columns: 2 },
  { name: 'interests', label: '興味のあること', type: 'checkbox', required: true, options: ['集客', '採用', '教育', '業務の効率化'] },
  { name: 'note', label: 'ご質問', type: 'textarea', required: false, placeholder: 'ご自由にお書きください' },
];

function publicForm(id: string, origin: string) {
  const base = {
    id,
    name: 'サービスのご案内フォーム',
    description: '内容を確認して、ご希望をお知らせください。\\nお急ぎの場合は LINE でご連絡ください。',
    fields: SURVEY_FIELDS as object[],
    isActive: true,
    onSubmitMessageContent: null as string | null,
    onSubmitWebhookFailMessage: null as string | null,
    consultationWebinarSlug: null as string | null,
    hasSubmitWebhook: false,
    webhookOrigin: null as string | null,
    webhookGateId: null as string | null,
  };
  if (id.startsWith('mock-gate')) {
    return {
      ...base,
      name: '特典の受け取りフォーム',
      fields: [SURVEY_FIELDS[0]!, SURVEY_FIELDS[6]!, { name: 'x_username', label: 'X のユーザー名', type: 'text', required: true }],
      onSubmitMessageContent: '条件をクリアしました！\n特典を LINE でお送りしました。',
      onSubmitWebhookFailMessage: '条件を満たしていません。ポストへの反応を確認してください。',
      hasSubmitWebhook: true,
      webhookOrigin: `${origin}${XH_PREFIX}`,
      webhookGateId: 'gate-mock',
    };
  }
  if (id.startsWith('mock-consult')) {
    return { ...base, fields: SURVEY_FIELDS.slice(0, 3), consultationWebinarSlug: id === 'mock-consult-nocal' ? 'mock-webinar-nocal' : 'mock-webinar' };
  }
  if (id === 'mock-simple' || id === 'mock-reject') return { ...base, fields: SURVEY_FIELDS.slice(0, 3) };
  if (id === 'mock-inactive') return { ...base, isActive: false };
  return base;
}

const REPLIERS = [
  { username: 'sample_taro', displayName: 'サンプル太郎', profileImageUrl: null },
  { username: 'sample_hanako', displayName: 'サンプル花子', profileImageUrl: null },
  { username: 'sample_jiro', displayName: 'サンプル次郎', profileImageUrl: null },
];

function jstDate(offsetDays: number): string {
  const d = new Date(Date.now() + 9 * 3600_000 + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function consultSlots(empty: boolean) {
  if (empty) return [];
  return [1, 2, 3].flatMap((day) =>
    ['10:00', '10:15', '10:30', '14:00', '14:15', '15:30'].map((start) => ({
      date: jstDate(day),
      start,
      end: start,
      startsAt: `${jstDate(day)}T${start}:00+09:00`,
    })),
  );
}

export const routes: MockRoute[] = [
  {
    method: 'GET',
    path: /^\/api\/forms\/[^/]+$/,
    handle: (req) => {
      const id = decodeURIComponent(req.url.pathname.split('/').pop() ?? '');
      if (id === 'mock-notfound') return fail(404, 'Form not found');
      return ok(publicForm(id, req.url.origin));
    },
  },
  { method: 'POST', path: /^\/api\/forms\/[^/]+\/opened$/, neverFail: true, handle: () => ({ body: { success: true } }) },
  { method: 'POST', path: /^\/api\/forms\/[^/]+\/partial$/, handle: () => ({ body: { success: true } }) },
  {
    method: 'POST',
    path: /^\/api\/forms\/[^/]+\/submit$/,
    handle: (req) => {
      const id = decodeURIComponent(req.url.pathname.split('/')[3] ?? '');
      if (id === 'mock-reject') return fail(400, 'This form is no longer accepting responses');
      const data = {
        id: 'sub-mock-1',
        formId: id,
        friendId: 'friend-mock',
        friendName: '試験 利用者',
        data: (req.body as { data?: object } | null)?.data ?? {},
        createdAt: new Date().toISOString(),
      };
      return ok(id === 'mock-gate-fail' ? { ...data, webhookPassed: false, webhookData: {} } : data, 201);
    },
  },
  { method: 'GET', path: new RegExp(`^${XH_PREFIX}/api/engagement-gates/[^/]+/repliers$`), handle: (req) => ok(req.scenario.has('empty') ? [] : REPLIERS) },
  {
    method: 'GET',
    path: new RegExp(`^${XH_PREFIX}/api/engagement-gates/[^/]+/verify$`),
    handle: (req) => {
      const username = req.url.searchParams.get('username') ?? '';
      if (username.startsWith('nobody')) return ok({ eligible: false, userNotFound: true });
      const eligible = !username.startsWith('late');
      return ok({
        eligible,
        conditions: [
          { type: 'reply', label: 'リプライ', required: true, passed: true },
          { type: 'like', label: 'いいね', required: true, passed: eligible },
          { type: 'repost', label: 'リポスト', required: false, passed: false },
          { type: 'follow', label: 'フォロー', required: true, passed: true },
        ],
      });
    },
  },
  {
    method: 'GET',
    path: /^\/api\/liff\/webinars\/[^/]+\/consultation-slots$/,
    handle: (req) => {
      const nocal = req.url.pathname.includes('mock-webinar-nocal');
      return {
        body: {
          ok: true,
          data: {
            calendarReady: !nocal,
            fallbackUrl: nocal ? 'https://example.com/booking' : null,
            menu: { id: 'menu-mock', name: '個別相談', durationMinutes: 15 },
            staff: { id: 'staff-mock', name: '担当者' },
            slots: nocal ? [] : consultSlots(req.scenario.has('empty')),
            existingBooking: null,
          },
        },
      };
    },
  },
  {
    method: 'POST',
    path: /^\/api\/liff\/webinars\/[^/]+\/consultation-book$/,
    handle: (req) => {
      const startsAt = (req.body as { startsAt?: string } | null)?.startsAt ?? new Date().toISOString();
      return {
        status: 201,
        body: { ok: true, data: { bookingId: 'booking-mock', status: 'confirmed', startsAt, endsAt: startsAt, meetUrl: 'https://meet.example.com/mock-room', externalEventId: 'ev-mock', created: true } },
      };
    },
  },
];
