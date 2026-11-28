// ウェビナー（?page=webinar&slug=）の偽の API。応答は本物と同じく `{success}` で包まない。
// フォームと個別相談の枠は form.ts の偽の応答が受ける（先に並ぶ）。
// 印（?liffMock= に足す）: waiting（待機ルーム）、replay（見逃し）、picker（予約メニュー）、
// gate（配信中だが未予約）、idle（開催予定なし）。無印は予約済みのライブ。empty は枠なし、fail は 500。
import type { MockReply, MockRoute } from '../types';

const nowSec = () => Math.floor(Date.now() / 1000);
const reply = (body: unknown, status = 200): MockReply => ({ status, body });
let registeredAt: number | null = null;
const bootAt = nowSec();

function upcoming(empty: boolean): number[] {
  if (empty) return [];
  const base = Math.ceil((nowSec() + 1800) / 1800) * 1800;
  return Array.from({ length: 12 }, (_, i) => base + i * 1800);
}

const comments = [
  { atSeconds: 560, authorName: 'さくら', body: '今日もよろしくお願いします' },
  { atSeconds: 590, authorName: 'みどり', body: '資料、見やすいです' },
  { atSeconds: 598, authorName: 'そら', body: 'ここ気になっていました' },
  { atSeconds: 612, authorName: 'ひなた', body: '勉強になります' },
  { atSeconds: 690, authorName: 'あおい', body: '質問してもいいですか' },
];
const waitingComments = [
  { atSeconds: -280, authorName: 'さくら', body: '早めに入りました' },
  { atSeconds: -270, authorName: 'みどり', body: '楽しみです' },
  { atSeconds: -250, authorName: 'そら', body: 'よろしくお願いします' },
];
const ctas = [
  { id: 'cta-url', atSeconds: 595, kind: 'url', title: '資料のダウンロード', body: '今日の資料を無料で配っています。', buttonLabel: '資料を受け取る', autoOpen: false, formId: null, url: 'https://example.com/material' },
  { id: 'cta-form', atSeconds: 601, kind: 'form', title: '個別相談のご案内', body: '回答すると、そのまま日時を選べます。', buttonLabel: '個別相談を申し込む', autoOpen: false, formId: 'form-mock', url: null },
];

function liveState(replay: boolean, scenarioEmpty: boolean) {
  return {
    live: true,
    ...(replay ? { replay: true } : {}),
    title: '集客につながる公式アカウントの作り方',
    durationSeconds: 3600,
    sessionStartAt: nowSec() - (replay ? 7200 : 600),
    offsetSeconds: replay ? 0 : 600,
    upcoming: upcoming(scenarioEmpty),
    registeredSessionAt: replay ? null : registeredAt,
    registeredForThisSession: true,
    // 実在しない URL。再生は失敗し、プレーヤーの失敗の表示が出る
    playlistUrl: '/webinar-assets/0.mock/mock-webinar/master.m3u8',
    cta: null,
    comments: replay ? comments.map((c) => ({ ...c, atSeconds: c.atSeconds - 540 })) : comments,
    ctas: replay ? ctas.map((c) => ({ ...c, atSeconds: c.atSeconds - 570 })) : ctas,
  };
}

export const routes: MockRoute[] = [
  {
    method: 'GET',
    path: /^\/api\/liff\/webinars\/[^/]+$/,
    handle: (req) => {
      const empty = req.scenario.has('empty');
      const title = '集客につながる公式アカウントの作り方';
      if (req.scenario.has('replay') || req.url.searchParams.has('sessionStartAt')) return reply(liveState(true, empty));
      if (req.scenario.has('waiting')) {
        const next = bootAt + 300;
        return reply({ live: false, waiting: true, title, nextSessionAt: next, offsetSeconds: nowSec() - next, comments: waitingComments });
      }
      if (req.scenario.has('idle')) return reply({ live: false, title, nextSessionAt: bootAt + 86400, upcoming: [], registeredSessionAt: null });
      if (req.scenario.has('picker')) {
        const list = upcoming(empty);
        return reply({ live: false, title, nextSessionAt: list[0] ?? null, upcoming: list, registeredSessionAt: registeredAt });
      }
      if (req.scenario.has('gate')) {
        return reply({ live: true, title, durationSeconds: 3600, sessionStartAt: nowSec() - 900, offsetSeconds: 900, upcoming: upcoming(empty), registeredSessionAt: registeredAt, registeredForThisSession: false, playlistUrl: '', cta: null, comments: [], ctas: [] });
      }
      return reply(liveState(false, empty));
    },
  },
  {
    method: 'POST',
    path: /^\/api\/liff\/webinars\/[^/]+\/register$/,
    handle: (req) => {
      const at = Number((req.body as { sessionStartAt?: number } | null)?.sessionStartAt);
      registeredAt = at;
      return reply({ ok: true, sessionStartAt: at, created: true });
    },
  },
  { method: 'POST', path: /^\/api\/liff\/webinars\/[^/]+\/(heartbeat|comments|cta-click|funnel-event)$/, handle: () => reply({ ok: true }) },
];
