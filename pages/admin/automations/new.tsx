// /admin/automations/new。オートメーションの作成。
import '../../../src/styles/pages/analytics.css';
import type { Href } from 'void/routes';
import { LinkButton, PageHeader } from '../../../src/ui';
import { AutomationForm, DEFAULT_AUTOMATION_VALUES } from '../../../src/ui/analytics/automation-form';
import type { Props } from './new.server';

export default function NewAutomationPage({ accountName }: Props) {
  return (
    <div className="lc-an-page">
      <PageHeader
        title="オートメーションの作成"
        breadcrumbs={[{ label: 'オートメーション', href: '/admin/automations' as Href }, { label: '作成' }]}
        description="イベントをきっかけに実行するアクションを決める。"
      />
      <AutomationForm
        mode="create"
        actionUrl="/admin/automations/new"
        initial={{ ...DEFAULT_AUTOMATION_VALUES, scope: accountName ? 'account' : 'all' }}
        accountName={accountName}
        cancel={
          <LinkButton href={'/admin/automations' as Href} variant="secondary">
            キャンセル
          </LinkButton>
        }
      />
    </div>
  );
}
