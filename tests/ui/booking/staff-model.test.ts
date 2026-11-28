// 予約のスタッフまわりの2画面で、画面とサーバーが共有する純粋な処理。
import { describe, expect, it } from 'vite-plus/test';
import {
  defaultWeekly,
  formRowsFrom,
  HHMM,
  MAX_OVERRIDE_MINUTES,
  parseOverride,
  weekdayName,
  weeklyFromRules,
  type MenuStaffRow,
} from '../../../src/ui/booking/staff-model';

const person = (over: Partial<MenuStaffRow> = {}): MenuStaffRow => ({
  staff_id: 's1',
  name: 'stylist-a',
  display_name: '佐藤（仮）',
  role: null,
  profile_image_url: null,
  is_designation_optional: 0,
  is_active: 1,
  is_offered: 1,
  override_duration_minutes: null,
  override_price: null,
  ...over,
});

describe('formRowsFrom', () => {
  it('提供の有無は真偽に、空の上書きは空欄に、数は文字にする', () => {
    expect(formRowsFrom([person({ is_offered: 0 }), person({ staff_id: 's2', override_duration_minutes: 45, override_price: 0 })])).toEqual([
      { staff_id: 's1', is_offered: false, override_duration_minutes: '', override_price: '' },
      { staff_id: 's2', is_offered: true, override_duration_minutes: '45', override_price: '0' },
    ]);
  });
});

describe('parseOverride', () => {
  it('空欄と null は基本値のまま', () => {
    expect(parseOverride('', 1, 10)).toEqual({ ok: true, value: null });
    expect(parseOverride('  ', 1, 10)).toEqual({ ok: true, value: null });
    expect(parseOverride(null, 1, 10)).toEqual({ ok: true, value: null });
    expect(parseOverride(undefined, 1, 10)).toEqual({ ok: true, value: null });
  });

  it('整数は範囲の中で受ける。数字でも文字でも同じ', () => {
    expect(parseOverride('45', 1, MAX_OVERRIDE_MINUTES)).toEqual({ ok: true, value: 45 });
    expect(parseOverride(45, 1, MAX_OVERRIDE_MINUTES)).toEqual({ ok: true, value: 45 });
    expect(parseOverride('0', 0, 100)).toEqual({ ok: true, value: 0 });
    expect(parseOverride(' 7 ', 0, 100)).toEqual({ ok: true, value: 7 });
  });

  it('範囲の外、小数、符号つき、数字以外は誤り', () => {
    for (const bad of ['0', '1441', '-5', '1.5', '1e3', 'abc', '１２', true, {}, []]) {
      expect(parseOverride(bad, 1, MAX_OVERRIDE_MINUTES), String(bad)).toEqual({ ok: false });
    }
    expect(parseOverride('99999999999999999999', 0, 10_000_000)).toEqual({ ok: false });
  });
});

describe('毎週の受付時間', () => {
  it('初めての初期値は月〜土 10:00〜19:00 で日曜は休み', () => {
    const week = defaultWeekly();
    expect(week).toHaveLength(7);
    expect(week[0]).toMatchObject({ weekday: 0, enabled: false });
    expect(week.slice(1).every((d) => d.enabled && d.start === '10:00' && d.end === '19:00')).toBe(true);
  });

  it('保存済みのルールがあれば、その曜日だけ受付にする', () => {
    const week = weeklyFromRules([
      { weekday: 2, start_time: '09:00', end_time: '12:00', is_active: 1 },
      { weekday: 5, start_time: '13:00', end_time: '20:00', is_active: 1 },
    ]);
    expect(week.filter((d) => d.enabled).map((d) => [d.weekday, d.start, d.end])).toEqual([
      [2, '09:00', '12:00'],
      [5, '13:00', '20:00'],
    ]);
    expect(week[0]).toMatchObject({ enabled: false });
  });

  it('無効のルールは受付に数えない。有効なルールが1つも無ければ初期値', () => {
    expect(weeklyFromRules([{ weekday: 1, start_time: '09:00', end_time: '12:00', is_active: 0 }])).toEqual(defaultWeekly());
    const mixed = weeklyFromRules([
      { weekday: 1, start_time: '09:00', end_time: '12:00', is_active: 0 },
      { weekday: 3, start_time: '10:00', end_time: '15:00', is_active: 1 },
    ]);
    expect(mixed.find((d) => d.weekday === 1)!.enabled).toBe(false);
    expect(mixed.find((d) => d.weekday === 3)!.enabled).toBe(true);
  });

  it('HH:MM の形と曜日の名前', () => {
    for (const ok of ['00:00', '09:30', '23:59']) expect(HHMM.test(ok), ok).toBe(true);
    for (const bad of ['24:00', '9:30', '12:60', '12:5', '', '12:00:00']) expect(HHMM.test(bad), bad).toBe(false);
    expect(weekdayName(0)).toBe('日曜日');
    expect(weekdayName(6)).toBe('土曜日');
    expect(weekdayName(9)).toBe('?曜日');
  });
});
