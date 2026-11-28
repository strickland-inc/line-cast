// フォーム画面の、画面に依らない処理。
// tests/ui/liff/form-logic.test.ts で確かめる。

export type FieldType = 'text' | 'email' | 'tel' | 'number' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'date';

export interface FormField {
  name: string;
  label: string;
  type: FieldType;
  required?: boolean;
  options?: string[];
  placeholder?: string;
  columns?: number;
}

/** `GET /api/forms/:id` の公開形（routes/api/forms/[id]/index.ts） */
export interface FormDef {
  id: string;
  name: string;
  description: string | null;
  fields: FormField[];
  isActive: boolean;
  hasSubmitWebhook: boolean;
  webhookOrigin: string | null;
  webhookGateId: string | null;
  onSubmitMessageContent?: string | null;
  onSubmitWebhookFailMessage?: string | null;
  consultationWebinarSlug?: string | null;
}

/** 入力中の値。checkbox だけ配列、ほかは文字列 */
export type FormValues = Record<string, string | string[]>;

export const X_USERNAME_FIELD = 'x_username';

export function emptyValues(fields: FormField[]): FormValues {
  const values: FormValues = {};
  for (const field of fields) values[field.name] = field.type === 'checkbox' ? [] : '';
  return values;
}

function textOf(value: string | string[] | undefined): string {
  return typeof value === 'string' ? value : '';
}

/** 必須の欄が空のものを、欄の名前ごとに返す。空なら通る */
export function validateRequired(fields: FormField[], values: FormValues): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    if (!field.required) continue;
    const value = values[field.name];
    const empty = field.type === 'checkbox' ? !Array.isArray(value) || value.length === 0 : textOf(value).trim() === '';
    if (empty) errors[field.name] = `${field.label} は必須項目です`;
  }
  return errors;
}

function ordered(field: FormField, value: string | string[] | undefined): string[] {
  const picked = Array.isArray(value) ? value : [];
  return (field.options ?? []).filter((option) => picked.includes(option));
}

/** `POST /submit` の `data`。値は整えずそのまま。checkbox は選択肢の順の配列、radio の未選択は空文字 */
export function collectData(fields: FormField[], values: FormValues): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const field of fields) {
    data[field.name] = field.type === 'checkbox' ? ordered(field, values[field.name]) : textOf(values[field.name]);
  }
  return data;
}

/** `POST /partial` の `data`。文字は前後の空白を落とす */
export function collectPartial(fields: FormField[], values: FormValues): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const field of fields) {
    data[field.name] = field.type === 'checkbox' ? ordered(field, values[field.name]) : textOf(values[field.name]).trim();
  }
  return data;
}

/** X のユーザー名の先頭の @ と前後の空白を落とす */
export function normalizeXUsername(value: string): string {
  return value.trim().replace(/^@/, '');
}

function originOf(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * X Harness を呼ぶ先。`?xh=` の origin が、フォームに保存された webhook の origin と一致するときだけ採用し、
 * それ以外は webhookOrigin を使う（任意の origin へ入力した X のユーザー名を送らせないため）
 */
export function resolveXHarnessBaseUrl(xhParam: string | null, webhookOrigin: string | null): string | null {
  if (!webhookOrigin) return null;
  const requested = xhParam ? (originOf(xhParam) ?? xhParam.replace(/\/$/, '')) : null;
  return requested && requested === webhookOrigin.replace(/\/$/, '') ? requested : webhookOrigin;
}

/** `?gate=` を優先し、無ければフォームの webhookGateId */
export function resolveGateId(gateParam: string | null, webhookGateId: string | null): string | null {
  return gateParam || webhookGateId || null;
}

/** 条件を満たしたときの文。Flex（JSON）のときは本文を出さず、LINE で送った旨にする */
export function webhookSuccessMessage(raw: string | null | undefined): string {
  const message = raw || '条件をクリアしました！';
  return message.trimStart().startsWith('{') ? '特典をLINEでお送りしました！' : message;
}

/** 本文の改行（実際の改行と、文字としての `\n`）で分ける */
export function splitLines(text: string): string[] {
  return text.split(/\\n|\n/);
}

/** サーバーの英語の文を、利用者に分かる文にする。知らない文はそのまま、空なら既定の文 */
export function submitErrorMessage(status: number, message: string): string {
  if (status === 401) return 'LINE の認証が切れました。LINE アプリでこのフォームを開き直してください。';
  if (message === 'This form is no longer accepting responses') return 'このフォームは現在受付を停止しています';
  if (message === 'Form not found') return 'フォームが見つかりません';
  if (message === 'Friend not found') return '友だち情報が見つかりません。公式アカウントを友だち追加してから、もう一度お試しください。';
  if (!message || /^HTTP \d+$/.test(message)) return '送信に失敗しました。しばらくしてから、もう一度お試しください。';
  return message;
}

export function safeHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function consultationDateTime(startsAt: string): string {
  return new Date(startsAt).toLocaleString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function consultationDateLabel(date: string): string {
  return new Date(`${date}T00:00:00+09:00`).toLocaleDateString('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  });
}
