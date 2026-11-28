import { describe, expect, it } from 'vite-plus/test';
import {
  DRIFT_TOLERANCE,
  advanceFeed,
  buildMeetingDateOptions,
  buildPlaylistUrl,
  countdownText,
  didRewind,
  expectedPosition,
  firstUrl,
  formatCountdown,
  groupSlotsByDate,
  heartbeatPosition,
  isAdmitted,
  isHttpUrl,
  layoutFields,
  loadErrorMessage,
  missingRequired,
  needsDriftCorrection,
  nextVisibleCount,
  requiredProgress,
  shouldTrackFunnel,
} from '../../../src/ui/liff/webinar/helpers';
import type { CtaCard, FormFieldDef } from '../../../src/ui/liff/webinar/types';

const card = (id: string, atSeconds: number): CtaCard => ({ id, atSeconds, kind: 'url', title: 't', body: null, buttonLabel: 'b', autoOpen: false, formId: null, url: 'https://e.com' });

describe('位置と補正', () => {
  it('期待位置は offset に経過秒を足す', () => {
    expect(expectedPosition(600, 2500)).toBe(602.5);
    expect(expectedPosition(-300, 1000)).toBe(-299);
  });
  it('ドリフトは許容を超えたときだけ補正し、metadata 前は補正しない', () => {
    expect(needsDriftCorrection({ readyState: 1, currentTime: 100, expected: 100 + DRIFT_TOLERANCE - 0.1 })).toBe(false);
    expect(needsDriftCorrection({ readyState: 1, currentTime: 100, expected: 100 + DRIFT_TOLERANCE })).toBe(true);
    expect(needsDriftCorrection({ readyState: 0, currentTime: 0, expected: 500 })).toBe(false);
  });
  it('巻き戻しは 1 秒より大きく戻ったとき', () => {
    expect(didRewind(10, 20)).toBe(true);
    expect(didRewind(19.5, 20)).toBe(false);
  });
  it('プレイリストの at は、ライブは期待位置、見逃しは 0、プレビューは付けない', () => {
    const base = { playlistUrl: '/webinar-assets/t/s/master.m3u8', expected: 601.9 };
    expect(buildPlaylistUrl({ ...base, preview: false, replay: false })).toBe('/webinar-assets/t/s/master.m3u8?at=601');
    expect(buildPlaylistUrl({ ...base, preview: false, replay: true })).toBe('/webinar-assets/t/s/master.m3u8?at=0');
    expect(buildPlaylistUrl({ ...base, preview: true, replay: false })).toBe('/webinar-assets/t/s/master.m3u8');
  });
  it('入場はプレビューか予約済みの本人だけ', () => {
    expect(isAdmitted(false, undefined)).toBe(false);
    expect(isAdmitted(false, false)).toBe(false);
    expect(isAdmitted(false, true)).toBe(true);
    expect(isAdmitted(true, undefined)).toBe(true);
  });
  it('ハートビートの位置は長さを超えない', () => {
    expect(heartbeatPosition(125.9, 3600)).toBe(125);
    expect(heartbeatPosition(4000, 3600)).toBe(3600);
  });
});

describe('台本の流し込み', () => {
  const comments = [
    { atSeconds: -10, authorName: 'a', body: '1' },
    { atSeconds: 5, authorName: 'b', body: '2' },
    { atSeconds: 50, authorName: 'c', body: '3' },
  ];
  it('位置に達したものだけを順に返し、カーソルを進める', () => {
    const first = advanceFeed({ comments, ctas: [card('x', 20)], cursor: { comment: 0, cta: 0 }, position: 6, keyPrefix: 's' });
    expect(first.items.map((i) => i.key)).toEqual(['s-0', 's-1']);
    expect(first.cursor).toEqual({ comment: 2, cta: 0 });
    const second = advanceFeed({ comments, ctas: [card('x', 20)], cursor: first.cursor, position: 60, keyPrefix: 's' });
    expect(second.items.map((i) => i.key)).toEqual(['s-2', 'c-x']);
    expect(second.newCards.map((c) => c.id)).toEqual(['x']);
  });
  it('同じ位置では二重に出さない', () => {
    const r = advanceFeed({ comments, ctas: [], cursor: { comment: 3, cta: 0 }, position: 999, keyPrefix: 's' });
    expect(r.items).toEqual([]);
  });
});

describe('ファネルの記録', () => {
  it('プレビューと未開始では送らない', () => {
    expect(shouldTrackFunnel({ preview: true, live: true, sessionStartAt: 1 })).toBe(false);
    expect(shouldTrackFunnel({ preview: false, live: false, sessionStartAt: 1 })).toBe(false);
    expect(shouldTrackFunnel({ preview: false, live: true, sessionStartAt: null })).toBe(false);
    expect(shouldTrackFunnel({ preview: false, live: true, sessionStartAt: 1 })).toBe(true);
  });
});

describe('表示の整形', () => {
  it('カウントダウン', () => {
    expect(formatCountdown(125)).toBe('2分05秒');
    expect(formatCountdown(3700)).toBe('1時間01分');
    expect(formatCountdown(-5)).toBe('0分00秒');
    expect(countdownText(null, 0)).toBe('');
    expect(countdownText(1100, 1_000_000)).toBe('1分40秒');
  });
  it('枠の追加表示は 6 件ずつ', () => {
    expect(nextVisibleCount(6, 48)).toBe(12);
    expect(nextVisibleCount(46, 48)).toBe(48);
  });
  it('読み込み失敗の文', () => {
    expect(loadErrorMessage(403)).toContain('友だち追加');
    expect(loadErrorMessage(404)).toContain('見つかりません');
    expect(loadErrorMessage(null)).toContain('読み込みに失敗');
  });
  it('URL の判定', () => {
    expect(isHttpUrl('https://a.example')).toBe(true);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(firstUrl('予約は https://a.example/x から。')).toBe('https://a.example/x');
    expect(firstUrl(null)).toBeNull();
  });
  it('枠を日付ごとにまとめる', () => {
    const s = (date: string, start: string) => ({ date, start, end: start, startsAt: `${date}T${start}` });
    expect(groupSlotsByDate([s('2026-12-01', '10:00'), s('2026-12-02', '10:00'), s('2026-12-01', '11:00')]).map(([d, l]) => [d, l.length])).toEqual([['2026-12-01', 2], ['2026-12-02', 1]]);
  });
  it('日付の候補は JST で 31 日分、先頭に本日', () => {
    const options = buildMeetingDateOptions('2026-12-30');
    expect(options).toHaveLength(31);
    expect(options[0]).toEqual({ value: '2026-12-30', label: '12/30(水)（本日）' });
    expect(options[2]!.value).toBe('2027-01-01');
  });
});

describe('埋め込みフォーム', () => {
  const fields: FormFieldDef[] = [
    { name: 'name', label: '名前', type: 'text', required: true },
    { name: 'meeting_date_1', label: '日付', type: 'date', required: true },
    { name: 'meeting_time_1', label: '時刻', type: 'select', options: ['10:00'] },
    { name: 'memo', label: 'メモ', type: 'textarea' },
  ];
  it('日付と時刻が揃えば「第N希望」の 1 組にまとめる', () => {
    const layout = layoutFields(fields);
    expect(layout.map((l) => l.kind)).toEqual(['single', 'meeting', 'single']);
    expect(layoutFields(fields.filter((f) => f.name !== 'meeting_time_1')).map((l) => l.kind)).toEqual(['single', 'single', 'single']);
  });
  it('必須の進み具合と未入力の文', () => {
    expect(requiredProgress(fields, { name: '山田' })).toEqual({ total: 2, done: 1, remaining: 1 });
    expect(missingRequired(fields, { name: ' ' })).toEqual({ name: '「名前」は必須項目です', meeting_date_1: '「日付」は必須項目です' });
    expect(missingRequired(fields, { name: 'a', meeting_date_1: '2026-12-01' })).toEqual({});
  });
});
