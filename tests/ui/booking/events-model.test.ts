// イベントの画面の純粋な関数（枠の一括作成、入力の検査、URL）。
import { describe, expect, it } from 'vite-plus/test';
import {
  draftFromEvent,
  eventAccountUrl,
  eventReservationUrl,
  eventTemplateUrl,
  validateDraft,
} from '../../../src/ui/booking/event-model';
import { MAX_BULK_SLOTS, generateBulkSlots, jstSlotIso } from '../../../src/ui/booking/event-slots';

describe('generateBulkSlots', () => {
  it('期間の中の選んだ曜日だけ、時刻ごとに JST を UTC にして作る', () => {
    // 2030-01-07 は月曜
    const slots = generateBulkSlots({
      startDate: '2030-01-06',
      endDate: '2030-01-08',
      weekdays: [1, 2],
      timePatterns: [
        { start: '10:00', end: '11:00' },
        { start: '08:00', end: '09:00' },
      ],
      capacity: 3,
    });
    expect(slots).toEqual([
      { starts_at: '2030-01-07T01:00:00.000Z', ends_at: '2030-01-07T02:00:00.000Z', capacity: 3 },
      { starts_at: '2030-01-06T23:00:00.000Z', ends_at: '2030-01-07T00:00:00.000Z', capacity: 3 },
      { starts_at: '2030-01-08T01:00:00.000Z', ends_at: '2030-01-08T02:00:00.000Z', capacity: 3 },
      { starts_at: '2030-01-07T23:00:00.000Z', ends_at: '2030-01-08T00:00:00.000Z', capacity: 3 },
    ]);
  });

  it('逆の期間、開始 ≥ 終了の時刻、崩れた日付は作らない', () => {
    const base = { weekdays: [0, 1, 2, 3, 4, 5, 6], capacity: null };
    expect(generateBulkSlots({ ...base, startDate: '2030-01-08', endDate: '2030-01-07', timePatterns: [{ start: '10:00', end: '11:00' }] })).toEqual([]);
    expect(generateBulkSlots({ ...base, startDate: '2030-01-07', endDate: '2030-01-07', timePatterns: [{ start: '11:00', end: '11:00' }] })).toEqual([]);
    expect(generateBulkSlots({ ...base, startDate: '2030-1-7', endDate: '2030-01-07', timePatterns: [{ start: '10:00', end: '11:00' }] })).toEqual([]);
  });

  it('上限を超える組み合わせは上限 + 1 件で止める（画面が断る）', () => {
    const slots = generateBulkSlots({
      startDate: '2030-01-01',
      endDate: '2031-12-31',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      timePatterns: [{ start: '10:00', end: '11:00' }],
      capacity: null,
    });
    expect(slots).toHaveLength(MAX_BULK_SLOTS + 1);
  });

  it('jstSlotIso は日付をまたぐ', () => {
    expect(jstSlotIso('2030-01-01', '00:30')).toBe('2029-12-31T15:30:00.000Z');
  });
});

describe('validateDraft', () => {
  it('断りの文を返す', () => {
    const d = { ...draftFromEvent(null, 'acc'), name: '', target_type: 'multi-account-dedup' as const, account_ids: [] };
    expect(validateDraft(d)).toMatchObject({
      name: 'イベント名は必須です',
      account_ids: '複数アカウント横断の場合は対象アカウントを1件以上選択してください',
    });
    expect(validateDraft({ ...d, name: 'x'.repeat(256), account_ids: ['acc'] }).name).toBe('イベント名は255字以内で入力してください');
  });

  it('新規の既定は前日リマインダあり、選択中のアカウントを横断の対象に含む', () => {
    const d = draftFromEvent(null, 'acc');
    expect(d.reminder_day_before_enabled).toBe(true);
    expect(d.account_ids).toEqual(['acc']);
  });
});

describe('予約 URL', () => {
  it('単一・テンプレート・アカウントごと', () => {
    expect(eventReservationUrl('https://w.example.test', 'L1', 'e1')).toBe('https://w.example.test/o?liffId=L1&page=event&id=e1');
    expect(eventTemplateUrl('e1')).toBe('https://liff.line.me/{{liff_id}}/?page=event&id=e1&liffId={{liff_id}}');
    expect(eventAccountUrl('L1', 'e1')).toBe('https://liff.line.me/L1/?page=event&id=e1&liffId=L1');
  });
});
