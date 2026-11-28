// GET /api/liff/webinars/:slug の応答は `{success}` で包まれない。
// 4つの形（見逃し再生・ライブ・待機ルーム・予約メニュー）を live と waiting で見分ける。

export interface LegacyCta {
  label: string;
  url: string;
  showAtSeconds: number;
}

/** チャット欄に流れる CTA カード。kind='form' は埋め込みフォーム、'url' は外部 URL */
export interface CtaCard {
  id: string;
  atSeconds: number;
  kind: 'form' | 'url';
  title: string;
  body: string | null;
  buttonLabel: string;
  autoOpen: boolean;
  formId: string | null;
  url: string | null;
}

export interface SakuraComment {
  atSeconds: number;
  authorName: string;
  body: string;
}

export interface LiveState {
  live: true;
  replay?: boolean;
  title: string;
  durationSeconds: number;
  sessionStartAt: number;
  offsetSeconds: number;
  playlistUrl: string;
  cta: LegacyCta | null;
  comments: SakuraComment[];
  ctas: CtaCard[];
  upcoming?: number[];
  registeredSessionAt?: number | null;
  registeredForThisSession?: boolean;
}

export interface WaitingState {
  live: false;
  waiting: true;
  title: string;
  nextSessionAt: number;
  offsetSeconds: number;
  comments: SakuraComment[];
}

export interface PickerState {
  live: false;
  waiting?: undefined;
  title: string;
  nextSessionAt: number | null;
  upcoming?: number[];
  registeredSessionAt?: number | null;
}

export type WebinarState = LiveState | WaitingState | PickerState;

export interface ChatItem {
  key: string;
  authorName: string;
  body: string;
  mine?: boolean;
  ctaCard?: CtaCard;
}

export type FunnelEventType =
  | 'cta_impression'
  | 'form_open'
  | 'form_start'
  | 'field_complete'
  | 'submit_attempt'
  | 'submit_success'
  | 'submit_error';

export type FormFieldType = 'text' | 'email' | 'tel' | 'number' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'date';

export interface FormFieldDef {
  name: string;
  label: string;
  type: FormFieldType;
  required?: boolean;
  options?: string[];
  placeholder?: string;
}

export interface FormDef {
  id: string;
  name: string;
  description: string | null;
  fields: FormFieldDef[];
  isActive: boolean;
  onSubmitMessageContent?: string | null;
}

export type FormValue = string | string[];

export interface ConsultationSlot {
  date: string;
  start: string;
  end: string;
  startsAt: string;
}

export interface ConsultationAvailability {
  calendarReady: boolean;
  fallbackUrl: string | null;
  menu: { id: string; name: string; durationMinutes: number };
  staff: { id: string; name: string };
  slots: ConsultationSlot[];
  existingBooking: { bookingId: string; status: string; startsAt: string; meetUrl: string | null } | null;
}

export interface BookedConsultation {
  bookingId: string;
  status: 'confirmed';
  startsAt: string;
  endsAt: string;
  meetUrl: string;
  externalEventId: string;
  created: boolean;
}

/** シートの状態。開いていなければ null */
export type SheetState =
  | { cta: CtaCard; phase: 'loading' }
  | { cta: CtaCard; phase: 'form'; def: FormDef }
  | { cta: CtaCard; phase: 'done'; def: FormDef }
  | { cta: CtaCard; phase: 'error'; message: string };
