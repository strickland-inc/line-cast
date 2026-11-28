// 疑似ライブの回の決め方。サーバーの時刻だけが権威。
// JST は夏時間の無い UTC+9 なので、epoch 秒を 9 時間ずらした整数の計算で日付と曜日を出す。
// 候補は「過去 duration 秒〜未来 8 日」。

const JST_OFFSET = 9 * 3600;
const DAY = 86400;
const LOOKAHEAD_DAYS = 8;

export interface ScheduleRule {
  type: 'daily' | 'weekly' | 'once';
  /** HH:MM（JST、daily と weekly） */
  time?: string;
  /** 0=日〜6=土（weekly） */
  days?: number[];
  /** ISO 8601（once） */
  at?: string;
}

export interface SessionState {
  live: boolean;
  sessionStartAt: number | null;
  offsetSeconds: number | null;
  nextSessionAt: number | null;
}

function parseTime(time: string): { h: number; m: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  return h > 23 || m > 59 ? null : { h, m };
}

/** schedule_json を読む。形の合わない規則は黙って捨てる（管理 API は件数の差で 400 にする） */
export function parseScheduleRules(json: string | null | undefined): ScheduleRule[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json ?? '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const rules: ScheduleRule[] = [];
  for (const r of raw as Array<Record<string, unknown> | null>) {
    if (!r || typeof r !== 'object') continue;
    if (r.type === 'once' && typeof r.at === 'string' && !Number.isNaN(Date.parse(r.at))) {
      rules.push({ type: 'once', at: r.at });
    } else if ((r.type === 'daily' || r.type === 'weekly') && typeof r.time === 'string' && parseTime(r.time)) {
      if (r.type === 'weekly' && !Array.isArray(r.days)) continue;
      rules.push({ type: r.type, time: r.time, days: r.type === 'weekly' ? (r.days as number[]) : undefined });
    }
  }
  return rules;
}

function candidateStarts(rules: ScheduleRule[], now: number, durationSeconds: number): number[] {
  const starts = new Set<number>();
  for (const rule of rules) {
    if (rule.type === 'once') {
      starts.add(Math.floor(Date.parse(rule.at!) / 1000));
      continue;
    }
    const time = parseTime(rule.time!)!;
    const firstDay = Math.floor((now - durationSeconds + JST_OFFSET) / DAY);
    const lastDay = Math.floor((now + JST_OFFSET) / DAY) + LOOKAHEAD_DAYS;
    for (let day = firstDay; day <= lastDay; day++) {
      // 1970-01-01 は木曜（4）
      if (rule.type === 'weekly' && !rule.days!.includes((day + 4) % 7)) continue;
      starts.add(day * DAY - JST_OFFSET + time.h * 3600 + time.m * 60);
    }
  }
  return [...starts].sort((a, b) => a - b);
}

/** 今ライブ中の回（開始 ≤ now < 開始 + 長さ）と、次の回 */
export function resolveSession(rules: ScheduleRule[], durationSeconds: number, now: number): SessionState {
  let liveStart: number | null = null;
  let next: number | null = null;
  for (const s of candidateStarts(rules, now, durationSeconds)) {
    if (s <= now && now < s + durationSeconds) liveStart = s;
    if (s > now && next === null) next = s;
  }
  return liveStart !== null
    ? { live: true, sessionStartAt: liveStart, offsetSeconds: now - liveStart, nextSessionAt: next }
    : { live: false, sessionStartAt: null, offsetSeconds: null, nextSessionAt: next };
}

/** now より後の開始時刻を昇順で count 件まで（予約メニュー） */
export function upcomingSessions(rules: ScheduleRule[], durationSeconds: number, now: number, count: number): number[] {
  return candidateStarts(rules, now, durationSeconds)
    .filter((s) => s > now)
    .slice(0, count);
}

export function nowEpoch(): number {
  return Math.floor(Date.now() / 1000);
}
