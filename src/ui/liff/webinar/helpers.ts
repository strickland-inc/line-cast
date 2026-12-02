import type {
  ChatItem,
  ConsultationSlot,
  CtaCard,
  FormFieldDef,
  FormValue,
  FunnelEventType,
  SakuraComment,
} from './types';

export const DRIFT_TOLERANCE = 5;
export const HEARTBEAT_MS = 30_000;
export const PREVIEW_RATES = [1, 1.25, 1.5, 2] as const;
export const SESSION_PAGE_SIZE = 6;
export const CHAT_LIMIT = 200;
export const COMMENT_MAX_LENGTH = 500;

export function expectedPosition(baseOffsetSeconds: number, elapsedMs: number): number {
  return baseOffsetSeconds + elapsedMs / 1000;
}

export interface DriftInput {
  readyState: number;
  currentTime: number;
  expected: number;
}

export function needsDriftCorrection({ readyState, currentTime, expected }: DriftInput): boolean {
  return readyState >= 1 && Math.abs(currentTime - expected) >= DRIFT_TOLERANCE;
}

export function didRewind(position: number, lastPosition: number): boolean {
  return position < lastPosition - 1;
}

export interface PlaylistInput {
  playlistUrl: string;
  preview: boolean;
  replay: boolean;
  expected: number;
}

export function buildPlaylistUrl({ playlistUrl, preview, replay, expected }: PlaylistInput): string {
  if (preview) return playlistUrl;
  const at = replay ? 0 : Math.max(0, Math.floor(expected));
  return `${playlistUrl}?at=${at}`;
}

export function isAdmitted(preview: boolean, registeredForThisSession: boolean | undefined): boolean {
  return preview || registeredForThisSession === true;
}

export function followsVideoClock(preview: boolean, replay: boolean): boolean {
  return preview || replay;
}

export interface FeedCursor {
  comment: number;
  cta: number;
}

export interface AdvanceInput {
  comments: SakuraComment[];
  ctas: CtaCard[];
  cursor: FeedCursor;
  position: number;
  keyPrefix: string;
}

export interface AdvanceResult {
  items: ChatItem[];
  cursor: FeedCursor;
  newCards: CtaCard[];
}

export function advanceFeed({ comments, ctas, cursor, position, keyPrefix }: AdvanceInput): AdvanceResult {
  const items: ChatItem[] = [];
  const newCards: CtaCard[] = [];
  let comment = cursor.comment;
  let cta = cursor.cta;
  while (comment < comments.length && comments[comment]!.atSeconds <= position) {
    const entry = comments[comment]!;
    items.push({ key: `${keyPrefix}-${comment}`, authorName: entry.authorName, body: entry.body });
    comment += 1;
  }
  while (cta < ctas.length && ctas[cta]!.atSeconds <= position) {
    const card = ctas[cta]!;
    items.push({ key: `c-${card.id}`, authorName: '', body: '', ctaCard: card });
    newCards.push(card);
    cta += 1;
  }
  return { items, cursor: { comment, cta }, newCards };
}

export function appendChat(previous: ChatItem[], items: ChatItem[]): ChatItem[] {
  return [...previous.slice(-CHAT_LIMIT), ...items];
}

export interface FunnelGate {
  preview: boolean;
  live: boolean;
  sessionStartAt: number | null;
}

export function shouldTrackFunnel({ preview, live, sessionStartAt }: FunnelGate): boolean {
  return !preview && live && sessionStartAt !== null;
}

export interface FunnelBody {
  sessionStartAt: number;
  eventType: FunnelEventType;
  ctaId: string;
  formId: string | null;
  fieldName: string;
}

export function funnelBody(sessionStartAt: number, eventType: FunnelEventType, card: CtaCard, fieldName = ''): FunnelBody {
  return { sessionStartAt, eventType, ctaId: card.id, formId: card.formId, fieldName };
}

export function heartbeatPosition(position: number, durationSeconds: number): number {
  return Math.min(Math.floor(position), durationSeconds);
}

const JST = 'Asia/Tokyo';

export function formatSession(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toLocaleString('ja-JP', {
    timeZone: JST,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
  });
}

export function formatCountdown(remainSeconds: number): string {
  const remain = Math.max(0, Math.floor(remainSeconds));
  const h = Math.floor(remain / 3600);
  const m = Math.floor((remain % 3600) / 60);
  const s = remain % 60;
  return h > 0 ? `${h}時間${String(m).padStart(2, '0')}分` : `${m}分${String(s).padStart(2, '0')}秒`;
}

export function countdownText(nextSessionAt: number | null, nowMs: number): string {
  if (nextSessionAt === null) return '';
  return formatCountdown(nextSessionAt - Math.floor(nowMs / 1000));
}

export function visibleSessions(upcoming: number[], count: number): number[] {
  return upcoming.slice(0, count);
}

export function nextVisibleCount(current: number, total: number): number {
  return Math.min(current + SESSION_PAGE_SIZE, total);
}

export function loadErrorMessage(status: number | null): string {
  if (status === 403) return 'この配信は友だち追加後にご覧いただけます。';
  if (status === 404) return 'この配信は見つかりませんでした。';
  return '読み込みに失敗しました。通信の状態を確かめて、もう一度お試しください。';
}

export function consultationErrorMessage(status: number | null): string {
  return status === 409
    ? 'この枠は先に予約されました。別の時間を選んでください。'
    : '日程を確定できませんでした。もう一度お試しください。';
}

export function groupSlotsByDate(slots: ConsultationSlot[]): Array<[string, ConsultationSlot[]]> {
  const groups = new Map<string, ConsultationSlot[]>();
  for (const slot of slots) {
    const list = groups.get(slot.date);
    if (list) list.push(slot);
    else groups.set(slot.date, [slot]);
  }
  return [...groups.entries()];
}

export function formatConsultationDate(startsAt: string): string {
  return new Date(startsAt).toLocaleString('ja-JP', {
    timeZone: JST,
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatSlotDate(date: string): string {
  return new Date(`${date}T00:00:00+09:00`).toLocaleDateString('ja-JP', {
    timeZone: JST,
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  });
}

export function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value);
}

export function firstUrl(text: string | null | undefined): string | null {
  return text?.match(/https?:\/\/[^\s]+/)?.[0] ?? null;
}

export function hasValue(value: FormValue | undefined): boolean {
  return Array.isArray(value) ? value.length > 0 : typeof value === 'string' && value.trim() !== '';
}

export interface RequiredProgress {
  total: number;
  done: number;
  remaining: number;
}

export function requiredProgress(fields: FormFieldDef[], values: Record<string, FormValue>): RequiredProgress {
  const required = fields.filter((field) => field.required);
  const done = required.filter((field) => hasValue(values[field.name])).length;
  return { total: required.length, done, remaining: required.length - done };
}

export function missingRequired(fields: FormFieldDef[], values: Record<string, FormValue>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (field.required && !hasValue(values[field.name])) errors[field.name] = `「${field.label}」は必須項目です`;
  }
  return errors;
}

export type FieldLayout =
  | { kind: 'single'; field: FormFieldDef }
  | { kind: 'meeting'; order: string; date: FormFieldDef; time: FormFieldDef };

export function layoutFields(fields: FormFieldDef[]): FieldLayout[] {
  const layout: FieldLayout[] = [];
  for (const field of fields) {
    const date = /^meeting_date_(\d+)$/.exec(field.name);
    const time = /^meeting_time_(\d+)$/.exec(field.name);
    if (time && fields.some((f) => f.name === `meeting_date_${time[1]}`)) continue;
    if (date) {
      const pair = fields.find((f) => f.name === `meeting_time_${date[1]}`);
      if (pair) {
        layout.push({ kind: 'meeting', order: date[1]!, date: field, time: pair });
        continue;
      }
    }
    layout.push({ kind: 'single', field });
  }
  return layout;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface MeetingDateOption {
  value: string;
  label: string;
}

export function buildMeetingDateOptions(todayJst: string, days = 31): MeetingDateOption[] {
  return Array.from({ length: days }, (_, offset) => {
    const date = new Date(`${todayJst}T00:00:00+09:00`);
    date.setUTCDate(date.getUTCDate() + offset);
    const value = new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
    const label = new Intl.DateTimeFormat('ja-JP', {
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      timeZone: JST,
    }).format(date);
    return { value, label: offset === 0 ? `${label}（本日）` : label };
  });
}

export function todayInJst(nowMs: number): string {
  return new Date(nowMs + JST_OFFSET_MS).toISOString().slice(0, 10);
}
