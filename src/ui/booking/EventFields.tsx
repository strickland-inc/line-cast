// イベントの「概要」と「公開設定」の入力欄。作成（/admin/events/new）と編集（/admin/events/edit）で使う。
// 値は親が持つ（EventDraft）。誤りは欄の下に文で出す（aria-describedby で結ぶのは FormField）。
import { Checkbox, Fieldset, RadioGroup, Select, Textarea, TextField } from '..';
import {
  CANCEL_DEADLINE_OPTIONS,
  EVENT_DESCRIPTION_MAX,
  MAX_BOOKINGS_OPTIONS,
  MESSAGE_EXTRA_MAX,
  OG_DESCRIPTION_MAX,
  OG_TITLE_MAX,
  REMINDER_HOURS_OPTIONS,
  type DraftErrors,
  type EventDraft,
} from './event-model';

export interface EventAccountChoice {
  id: string;
  name: string;
  country: string | null;
  isActive: boolean;
}

interface FieldsProps {
  draft: EventDraft;
  errors: DraftErrors;
  set: <K extends keyof EventDraft>(key: K, value: EventDraft[K]) => void;
}

function count(value: string, max: number) {
  return `${value.length.toLocaleString('ja-JP')} / ${max.toLocaleString('ja-JP')}字`;
}

export function EventOverviewFields({
  draft,
  errors,
  set,
  accounts,
  currentAccountId,
}: FieldsProps & { accounts: EventAccountChoice[]; currentAccountId: string }) {
  const choices = accounts.filter((a) => a.isActive || draft.account_ids.includes(a.id) || a.id === currentAccountId);
  return (
    <div className="lc-stack lc-stack--sm">
      <TextField
        label="イベント名"
        required
        maxLength={255}
        hint="例: 第1回 新サービス説明会"
        value={draft.name}
        onChange={(e) => set('name', e.target.value)}
        error={errors.name}
      />
      <TextField
        label="開催場所"
        hint="例: 本社 3階 セミナールーム、オンライン"
        value={draft.venue_name}
        onChange={(e) => set('venue_name', e.target.value)}
        error={errors.venue_name}
      />
      <TextField
        label="会場 URL"
        type="url"
        inputMode="url"
        hint="地図やオンライン会議の URL"
        value={draft.venue_url}
        onChange={(e) => set('venue_url', e.target.value)}
        error={errors.venue_url}
      />
      <TextField
        label="イベント画像の URL"
        type="url"
        inputMode="url"
        hint="予約画面の上に出す画像。https:// で始まる URL を入力してください。"
        value={draft.image_url}
        onChange={(e) => set('image_url', e.target.value)}
        error={errors.image_url}
      />
      <Textarea
        label="イベント詳細"
        rows={8}
        hint={`開催の趣旨、注意事項、持ち物など。${count(draft.description, EVENT_DESCRIPTION_MAX)}`}
        value={draft.description}
        onChange={(e) => set('description', e.target.value)}
        error={errors.description}
      />
      <Checkbox
        label="詳細を中央揃えで表示する"
        checked={draft.description_centered}
        onChange={(e) => set('description_centered', e.target.checked)}
      />
      <Select
        label="1人あたりの予約回数"
        options={MAX_BOOKINGS_OPTIONS}
        value={draft.max_bookings_per_friend}
        onChange={(e) => set('max_bookings_per_friend', e.target.value)}
        error={errors.max_bookings_per_friend}
      />
      <RadioGroup
        label="公開対象"
        name="target_type"
        value={draft.target_type}
        onChange={(v) => set('target_type', v as EventDraft['target_type'])}
        options={[
          { value: 'single', label: '単一アカウント', hint: '選択中の LINE アカウントだけで受け付けます。' },
          {
            value: 'multi-account-dedup',
            label: '複数アカウント横断',
            hint: '複数の LINE アカウントで同じイベントを受け付け、同じ人の重複予約をまとめます。',
          },
        ]}
      />
      {draft.target_type === 'multi-account-dedup' && (
        <Fieldset label="対象のアカウント" required error={errors.account_ids} hint="選択中のアカウントは外せません。">
          {choices.map((a) => {
            const isCurrent = a.id === currentAccountId;
            const checked = isCurrent || draft.account_ids.includes(a.id);
            return (
              <Checkbox
                key={a.id}
                label={`${a.country ? `${a.country} ` : ''}${a.name}${isCurrent ? '（選択中・必須）' : ''}${a.isActive ? '' : '（無効）'}`}
                checked={checked}
                disabled={isCurrent}
                onChange={(e) =>
                  set(
                    'account_ids',
                    e.target.checked
                      ? [...draft.account_ids.filter((id) => id !== a.id), a.id]
                      : draft.account_ids.filter((id) => id !== a.id),
                  )
                }
              />
            );
          })}
        </Fieldset>
      )}
    </div>
  );
}

export function EventPublishFields({ draft, errors, set }: FieldsProps) {
  return (
    <div className="lc-stack lc-stack--sm">
      <Checkbox
        label="承認制にする"
        hint="オン: 友だちが予約しても、運営が承認するまで確定しません。オフ: 定員に空きがあればすぐに確定します。"
        checked={draft.requires_approval}
        onChange={(e) => set('requires_approval', e.target.checked)}
      />
      <Select
        label="友だちからのキャンセルの期限"
        options={CANCEL_DEADLINE_OPTIONS}
        value={draft.cancel_deadline_hours_before}
        onChange={(e) => set('cancel_deadline_hours_before', e.target.value)}
        error={errors.cancel_deadline_hours_before}
      />
      <Checkbox
        label="前日にリマインダーを送る"
        hint="前日の 18:00（日本時間）に LINE で知らせます。"
        checked={draft.reminder_day_before_enabled}
        onChange={(e) => set('reminder_day_before_enabled', e.target.checked)}
      />
      <Select
        label="開始前のリマインダー"
        options={REMINDER_HOURS_OPTIONS}
        value={draft.reminder_hours_before}
        onChange={(e) => set('reminder_hours_before', e.target.value)}
        error={errors.reminder_hours_before}
      />
      <Textarea
        label="予約確定メッセージへの追記"
        rows={3}
        hint={`予約した友だちだけに届く通知の末尾に足します（オンライン会議の URL など）。空欄なら既定の文だけ。${count(draft.confirmation_message_extra, MESSAGE_EXTRA_MAX)}`}
        value={draft.confirmation_message_extra}
        onChange={(e) => set('confirmation_message_extra', e.target.value)}
        error={errors.confirmation_message_extra}
      />
      <Textarea
        label="リマインドメッセージへの追記"
        rows={3}
        hint={`リマインダーの末尾に足します。${count(draft.reminder_message_extra, MESSAGE_EXTRA_MAX)}`}
        value={draft.reminder_message_extra}
        onChange={(e) => set('reminder_message_extra', e.target.value)}
        error={errors.reminder_message_extra}
      />
      <RadioGroup
        label="公開状態"
        name="is_published"
        value={draft.is_published ? 'published' : 'draft'}
        onChange={(v) => set('is_published', v === 'published')}
        options={[
          { value: 'draft', label: '下書き', hint: '友だちの予約画面には出ません。' },
          { value: 'published', label: '公開する', hint: '予約 URL から予約を受け付けます。' },
        ]}
      />
      <Fieldset label="リンクのプレビュー（OGP）" hint="LINE でリンクを送ったときに出るタイトル・説明・画像。空欄ならイベントの内容から自動で作ります。">
        <TextField
          label="タイトル"
          maxLength={OG_TITLE_MAX}
          hint={count(draft.og_title, OG_TITLE_MAX)}
          value={draft.og_title}
          onChange={(e) => set('og_title', e.target.value)}
          error={errors.og_title}
        />
        <Textarea
          label="説明"
          rows={2}
          maxLength={OG_DESCRIPTION_MAX}
          hint={count(draft.og_description, OG_DESCRIPTION_MAX)}
          value={draft.og_description}
          onChange={(e) => set('og_description', e.target.value)}
          error={errors.og_description}
        />
        <TextField
          label="画像の URL"
          type="url"
          inputMode="url"
          value={draft.og_image_url}
          onChange={(e) => set('og_image_url', e.target.value)}
          error={errors.og_image_url}
        />
      </Fieldset>
    </div>
  );
}
