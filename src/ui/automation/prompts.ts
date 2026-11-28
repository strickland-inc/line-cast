// /admin/webhooks の「CC に依頼」の見本。
// 本物のシークレットや URL は書かない。依頼文は Claude Code に貼って使う。
import type { PromptTemplate } from '../analytics/PromptTemplates';

export const WEBHOOK_PROMPTS: PromptTemplate[] = [
  {
    title: 'Webhook設定ガイド',
    prompt: [
      'LINE CAST の Webhook を設定したいです。次の手順で進めてください。',
      '',
      '1. 受信（外部サービス → LINE CAST）か送信（LINE CAST → 外部サービス）かを私に確認する',
      '2. 受信なら、/admin/webhooks で受信 Webhook を作成する手順と、送り手に設定する値を説明する',
      '   - エンドポイント URL は、画面に出る「エンドポイント URL」をそのまま使う',
      '   - 送り手は X-Webhook-Timestamp（UNIX 秒）と、X-Webhook-Signature（HMAC-SHA256 の16進。対象は「<タイムスタンプ>.<本文>」）を付ける',
      '3. 送信なら、受け取る側の URL（https:// 必須）と、通知してほしいイベントタイプを私に確認して、作成の手順を説明する',
      '4. シークレットは32文字以上で、作成時に一度しか表示されない。保存先を決めてから作るよう案内する',
    ].join('\n'),
  },
  {
    title: 'Webhookデバッグ',
    prompt: [
      'LINE CAST の Webhook が動きません。原因を切り分けてください。',
      '',
      '1. /admin/webhooks で、対象の Webhook の状態が「有効」か、シークレットが「設定済み」かを確認する',
      '2. 受信の場合は、送り手が付けている署名が合っているかを確かめる',
      '   - 署名の対象は「<X-Webhook-Timestamp>.<本文そのまま>」。本文を整形し直していないか',
      '   - タイムスタンプが現在時刻の前後5分以内か',
      '   - シークレットの前後に空白が混ざっていないか',
      '3. 送信の場合は、URL が https:// で始まっているか、イベントタイプが一致しているか（すべては *）を確かめる',
      '4. 確かめた事実と、まだ確かめていない仮説を分けて報告する',
    ].join('\n'),
  },
];
