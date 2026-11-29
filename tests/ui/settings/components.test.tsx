// 設定の画面の部品（src/ui/settings）の主要な表示。
import '../happy';
import { act } from 'react';
import { describe, expect, it } from 'vite-plus/test';
import { EmergencyResult, type EmergencyStopView } from '../../../src/ui/settings/EmergencyResult';
import { MigrationStatusBadge, RiskBadge } from '../../../src/ui/settings/health-labels';
import { UsersTable, type UnifiedUser } from '../../../src/ui/settings/UsersTable';
import { mount, ssr } from '../dom';

const empty = { stopped: 0, failed: 0, errors: [] as string[] };

function stopResult(overrides: Partial<EmergencyStopView['results']>, ok: boolean): EmergencyStopView {
  return {
    ok,
    stoppedAt: '2026-11-26T10:00:00.000+09:00',
    lineAccountId: null,
    results: { broadcasts: empty, scenarios: empty, automations: empty, autoReplies: empty, reminders: empty, ...overrides },
  };
}

describe('EmergencyResult', () => {
  it('失敗があれば「止められなかった」と出し、完了とは言わない', () => {
    const root = ssr(
      <EmergencyResult
        result={stopResult({ scenarios: { stopped: 2, failed: 0, errors: [] }, reminders: { stopped: 0, failed: 1, errors: ['r1: locked'] } }, false)}
        categories={['scenarios', 'reminders']}
        scopeLabel="全アカウント"
      />,
    );
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('止められなかったものがあります');
    expect(root.textContent).not.toContain('すべて止めました');
    expect(root.textContent).toContain('リマインダー');
    expect(root.textContent).toContain('r1: locked');
    const rows = [...root.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('th')!.textContent);
    expect(rows).toEqual(['シナリオ', 'リマインダー']);
  });

  it('全部止まれば成功と件数', () => {
    const root = ssr(
      <EmergencyResult result={stopResult({ broadcasts: { stopped: 3, failed: 0, errors: [] } }, true)} categories={['broadcasts']} scopeLabel="全アカウント" />,
    );
    expect(root.querySelector('[role="status"]')!.textContent).toContain('選んだ種類をすべて止めました');
    expect(root.textContent).toContain('合計 3 件');
  });
});

describe('health labels', () => {
  it('リスクと移行の状態は文字で示す', () => {
    expect(ssr(<RiskBadge level="danger" />).textContent).toBe('リスク：危険');
    expect(ssr(<MigrationStatusBadge status="failed" />).textContent).toBe('失敗');
  });
});

describe('UsersTable', () => {
  const row: UnifiedUser = {
    identityKey: 'uid:abcdefghijklmnop',
    identityKeyKind: 'uid',
    displayName: '見本 太郎',
    accounts: [{ accountId: 'a', accountName: 'A 店', lineUserId: 'U1', isFollowing: true, joinedAt: '2026-11-01T10:00:00.000', friendId: 'f1' }],
    xUsername: 'sample',
    emails: ['a@example.test', 'b@example.test'],
    phones: [],
    isDuplicate: false,
  };

  it('詳細はボタン（aria-expanded）で開閉し、行見出しは名前', () => {
    const m = mount(<UsersTable rows={[row]} />);
    const button = m.container.querySelector('button[aria-expanded]') as HTMLButtonElement;
    const detail = m.container.querySelector(`#${button.getAttribute('aria-controls')}`) as HTMLElement;
    expect(m.container.querySelector('tbody th[scope="row"]')!.textContent).toContain('見本 太郎');
    expect(m.container.textContent).toContain('a@example.test ほか1件');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(detail.hidden).toBe(true);
    act(() => button.click());
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(detail.hidden).toBe(false);
    expect(detail.textContent).toContain('uid:abcdefghijklmnop');
    m.unmount();
  });

  it('0件なら空の行', () => {
    expect(ssr(<UsersTable rows={[]} />).textContent).toContain('該当するユーザーはいません');
  });
});
