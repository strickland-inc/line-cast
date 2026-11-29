import { Notification, StatusBadge } from '../feedback';
import { formatJstDateTime } from '../booking/format';

export const EMERGENCY_LABELS = {
  broadcasts: { label: '一斉配信', hint: '予約済みの一斉配信を下書きに戻します。送信中の配信には触りません。' },
  scenarios: { label: 'シナリオ', hint: '有効なシナリオ配信を無効にします。' },
  automations: { label: 'オートメーション', hint: '有効なオートメーションを無効にします。' },
  autoReplies: { label: '自動返信', hint: '有効な自動返信ルールを無効にします。' },
  reminders: { label: 'リマインダー', hint: '有効なリマインダーを無効にします。' },
} as const;

export type EmergencyCategoryKey = keyof typeof EMERGENCY_LABELS;

export interface EmergencyStopView {
  ok: boolean;
  stoppedAt: string;
  lineAccountId: string | null;
  results: Record<EmergencyCategoryKey, { stopped: number; failed: number; errors: string[] }>;
}

/**
 * Result of an emergency stop, per category. When anything failed the
 * banner says so (never 「完了」), and the failed rows list their errors.
 */
export function EmergencyResult({
  result,
  categories,
  scopeLabel,
}: {
  result: EmergencyStopView;
  categories: EmergencyCategoryKey[];
  scopeLabel: string;
}) {
  const failedKinds = categories.filter((k) => result.results[k].failed > 0);
  const stoppedTotal = categories.reduce((n, k) => n + result.results[k].stopped, 0);
  return (
    <section className="lc-stack lc-stack--sm" aria-labelledby="emergency-result-title">
      <h2 id="emergency-result-title" className="lc-settings-section-title">
        実行結果
      </h2>
      {result.ok ? (
        <Notification type="success" title="選んだ種類をすべて止めました" headingLevel={3}>
          <p>
            {formatJstDateTime(result.stoppedAt)} に{scopeLabel}で実行し、合計 {stoppedTotal} 件を止めました。
          </p>
        </Notification>
      ) : (
        <Notification type="error" title="止められなかったものがあります" headingLevel={3}>
          <p>
            {formatJstDateTime(result.stoppedAt)} に{scopeLabel}で実行しましたが、
            {failedKinds.map((k) => EMERGENCY_LABELS[k].label).join('、')}
            で失敗がありました。失敗したものは動いたままの可能性があります。下の表の内容を確かめ、もう一度実行するか、それぞれの画面で止めてください。
          </p>
        </Notification>
      )}
      <div className="lc-table" role="region" aria-labelledby="emergency-table-caption" tabIndex={0}>
        <table className="lc-table__table">
          <caption id="emergency-table-caption" className="lc-table__caption">
            種類ごとの結果
          </caption>
          <thead>
            <tr>
              <th scope="col" className="lc-table__th">種類</th>
              <th scope="col" className="lc-table__th">状態</th>
              <th scope="col" className="lc-table__th lc-table__cell--end">止めた件数</th>
              <th scope="col" className="lc-table__th lc-table__cell--end">失敗した件数</th>
              <th scope="col" className="lc-table__th">失敗の内容</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((key) => {
              const r = result.results[key];
              return (
                <tr key={key}>
                  <th scope="row" className="lc-table__cell">
                    {EMERGENCY_LABELS[key].label}
                  </th>
                  <td className="lc-table__cell">
                    {r.failed > 0 ? (
                      <StatusBadge tone="danger">失敗あり</StatusBadge>
                    ) : r.stopped > 0 ? (
                      <StatusBadge tone="success">停止済み</StatusBadge>
                    ) : (
                      <StatusBadge>止める対象なし</StatusBadge>
                    )}
                  </td>
                  <td className="lc-table__cell lc-table__cell--end">{r.stopped}件</td>
                  <td className="lc-table__cell lc-table__cell--end">{r.failed}件</td>
                  <td className="lc-table__cell">
                    {r.errors.length === 0 ? (
                      '—'
                    ) : (
                      <ul className="lc-settings-detail__list">
                        {r.errors.map((e, i) => (
                          <li key={i} className="lc-settings-break">
                            {e}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
