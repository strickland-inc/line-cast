// 分析と自動化の画面で出す、種類の名前。サーバーの入力の検査もこの一覧を使う。

/** CV ポイントのイベントタイプ（/admin/conversions） */
export const CONVERSION_EVENT_TYPES = [
  { value: 'friend_add', label: '友だち追加' },
  { value: 'rich_menu_tap', label: 'リッチメニュータップ' },
  { value: 'url_click', label: 'URLクリック' },
  { value: 'form_submit', label: 'フォーム送信' },
  { value: 'keyword_sent', label: 'キーワード送信' },
  { value: 'scenario_step', label: 'シナリオステップ到達' },
  { value: 'liff_view', label: 'LIFF閲覧' },
  { value: 'purchase', label: '購入完了' },
  { value: 'custom', label: 'カスタム' },
] as const;

export function conversionEventLabel(value: string): string {
  return CONVERSION_EVENT_TYPES.find((t) => t.value === value)?.label ?? value;
}

/** オートメーションのトリガー（/admin/automations） */
export const AUTOMATION_EVENT_TYPES = [
  { value: 'friend_add', label: '友だち追加' },
  { value: 'tag_change', label: 'タグ変更' },
  { value: 'score_threshold', label: 'スコア閾値' },
  { value: 'cv_fire', label: 'CV発火' },
  { value: 'message_received', label: 'メッセージ受信' },
  { value: 'postback_received', label: 'ポストバック受信' },
  { value: 'calendar_booked', label: 'カレンダー予約' },
] as const;

export function automationEventLabel(value: string): string {
  return AUTOMATION_EVENT_TYPES.find((t) => t.value === value)?.label ?? value;
}

/** オートメーションのアクション（/admin/automations） */
export const AUTOMATION_ACTION_TYPES = [
  { value: 'add_tag', label: 'タグ追加' },
  { value: 'remove_tag', label: 'タグ削除' },
  { value: 'start_scenario', label: 'シナリオ開始' },
  { value: 'send_message', label: 'メッセージ送信' },
  { value: 'send_webhook', label: 'Webhook送信' },
  { value: 'switch_rich_menu', label: 'リッチメニュー切替' },
] as const;

export function automationActionLabel(value: string): string {
  return AUTOMATION_ACTION_TYPES.find((t) => t.value === value)?.label ?? value;
}
