// /admin/emergency。予約済みの一斉配信、シナリオ、オートメーション、自動返信、リマインダをまとめて止める。
// 実行は owner と admin。結果は種類ごとに出し、1つでも失敗したら失敗と表示する。
import '../../../src/styles/pages/settings.css';
import { useState } from 'react';
import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Fieldset,
  LinkButton,
  Notification,
  PageHeader,
  RadioGroup,
} from '../../../src/ui';
import { PageNoticeBanner } from '../../../src/ui/booking';
import {
  EMERGENCY_LABELS,
  EmergencyResult,
  type EmergencyCategoryKey,
  type EmergencyStopView,
} from '../../../src/ui/settings/EmergencyResult';
import { useSettingsAction } from '../../../src/ui/settings/useSettingsAction';
import type { Props } from './index.server';

const ALL = Object.keys(EMERGENCY_LABELS) as EmergencyCategoryKey[];

interface LastRun {
  categories: EmergencyCategoryKey[];
  result: EmergencyStopView;
  scopeLabel: string;
}

export default function EmergencyPage({ selectedAccount, canExecute }: Props) {
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [categories, setCategories] = useState<Set<EmergencyCategoryKey>>(() => new Set(ALL));
  const [error, setError] = useState<string | undefined>();
  const [confirming, setConfirming] = useState(false);
  const [last, setLast] = useState<LastRun | null>(null);
  const page = useSettingsAction();

  const scopeLabel = scope === 'all' ? '全アカウント' : `「${selectedAccount?.name ?? ''}」だけ`;
  const chosen = ALL.filter((k) => categories.has(k));

  const toggle = (key: EmergencyCategoryKey, on: boolean) =>
    setCategories((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const execute = async () => {
    const runScope = scopeLabel;
    const res = await page.run('stop', '/admin/emergency?stop', { data: { scope, categories: chosen.join(',') } });
    setConfirming(false);
    const payload = res?.result as { kind?: string; categories?: EmergencyCategoryKey[]; result?: EmergencyStopView } | undefined;
    if (payload?.kind === 'emergency' && payload.result) {
      setLast({ categories: payload.categories ?? chosen, result: payload.result, scopeLabel: runScope });
    }
  };

  return (
    <div className="lc-stack">
      <PageHeader
        title="緊急コントロール"
        description="誤配信や BAN の兆候があるときに、自動で送る仕組みをまとめて止めます。対象は既定で全アカウントです。"
      />
      <Notification type="warning" announce="none" title="この操作はすぐに実行されます">
        <p>
          止めたものは自動では再開しません。再開するときは、一斉配信・シナリオ配信・オートメーション・自動返信ルール・リマインダの各画面で、1件ずつ有効にし直してください。
        </p>
      </Notification>
      <PageNoticeBanner notice={page.notice} onDismiss={page.clearNotice} />
      {last && <EmergencyResult result={last.result} categories={last.categories} scopeLabel={last.scopeLabel} />}
      <Card title="自動の送信をまとめて止める">
        {canExecute ? (
          <form
            className="lc-stack lc-stack--sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (chosen.length === 0) {
                setError('止める種類を1つ以上選んでください');
                return;
              }
              if (scope === 'selected' && !selectedAccount) {
                setError('サイドバーでアカウントを選んでから実行してください');
                return;
              }
              setError(undefined);
              setConfirming(true);
            }}
          >
            <RadioGroup
              label="対象のアカウント"
              name="scope"
              required
              value={scope}
              onChange={(v) => setScope(v as 'all' | 'selected')}
              options={[
                { value: 'all', label: '全アカウント', hint: '登録しているすべての LINE アカウントの分を止めます。' },
                {
                  value: 'selected',
                  label: selectedAccount ? `選択中のアカウントだけ（${selectedAccount.name}）` : '選択中のアカウントだけ',
                  hint: 'サイドバーで選んでいるアカウントの分だけを止めます。',
                  disabled: !selectedAccount,
                },
              ]}
            />
            <Fieldset label="止める種類" required error={error}>
              {ALL.map((key) => (
                <Checkbox
                  key={key}
                  label={EMERGENCY_LABELS[key].label}
                  hint={EMERGENCY_LABELS[key].hint}
                  checked={categories.has(key)}
                  onChange={(e) => toggle(key, e.target.checked)}
                />
              ))}
            </Fieldset>
            <div>
              <Button type="submit" variant="danger" icon="pause">
                緊急停止を実行
              </Button>
            </div>
          </form>
        ) : (
          <p>緊急停止は、オーナーと管理者だけが実行できます。必要なときは管理者に連絡してください。</p>
        )}
      </Card>
      <Card title="BAN の兆候があるとき">
        <div className="lc-stack lc-stack--sm">
          <p>アカウントのリスクとエラーの記録を確かめ、危険なアカウントの友だちを別のアカウントへ移します。</p>
          <div>
            <LinkButton href="/admin/health" iconEnd="chevron-right">
              BAN 検知を開く
            </LinkButton>
          </div>
        </div>
      </Card>
      <ConfirmDialog
        open={confirming}
        title="緊急停止を実行しますか？"
        confirmLabel="停止する"
        danger
        pending={page.pending === 'stop'}
        onCancel={() => setConfirming(false)}
        onConfirm={execute}
      >
        <p>
          {scopeLabel}の{chosen.map((k) => EMERGENCY_LABELS[k].label).join('、')}を止めます。止めたものは自動では再開しません。
        </p>
      </ConfirmDialog>
    </div>
  );
}
