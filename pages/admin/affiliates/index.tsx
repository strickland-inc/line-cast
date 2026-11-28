// /admin/affiliates。アフィリエイター・案件・成果承認。
// タブは URL の ?tab=（既定はアフィリエイター）。切り替えると loader がそのタブに要るものだけ読む。
import '../../../src/styles/pages/analytics.css';
import { Link } from '@void/react';
import type { Href } from 'void/routes';
import { PageHeader } from '../../../src/ui';
import { cx } from '../../../src/ui/cx';
import { AffiliatorsTab } from '../../../src/ui/analytics/affiliate-affiliators';
import { ApprovalsTab } from '../../../src/ui/analytics/affiliate-approvals';
import { OffersTab } from '../../../src/ui/analytics/affiliate-offers';
import { LoadFailure, NavigationBusy } from '../../../src/ui/analytics/PageStates';
import type { Props } from './index.server';

const TABS = [
  { id: 'affiliates', label: 'アフィリエイター', href: '/admin/affiliates' },
  { id: 'offers', label: '案件', href: '/admin/affiliates?tab=offers' },
  { id: 'approvals', label: '成果承認', href: '/admin/affiliates?tab=approvals' },
] as const;

const FAILURE: Record<Props['tab'], string> = {
  affiliates: 'アフィリエイターを読み込めませんでした',
  offers: '案件を読み込めませんでした',
  approvals: '成果を読み込めませんでした',
};

export default function AffiliatesPage(props: Props) {
  const { tab, loadFailed } = props;
  return (
    <div className="lc-an-page">
      <PageHeader
        title="アフィリエイト"
        description="アフィリエイター管理・ASP 案件・成果承認"
        meta="アフィリエイター・案件・成果は、すべての LINE アカウントの分を表示しています。"
      />

      <nav className="lc-an-aff-tabs" aria-label="アフィリエイトの表示">
        <ul className="lc-an-aff-tabs__list" role="list">
          {TABS.map((t) => (
            <li key={t.id}>
              <Link
                href={t.href as Href}
                className={cx('lc-an-aff-tabs__link', t.id === tab && 'lc-an-aff-tabs__link--current')}
                aria-current={t.id === tab ? 'page' : false}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <NavigationBusy />

      {loadFailed ? (
        <LoadFailure title={FAILURE[tab]} />
      ) : tab === 'offers' ? (
        <OffersTab offers={props.offers} options={props.options} />
      ) : tab === 'approvals' ? (
        <ApprovalsTab approvals={props.approvals} status={props.status} canManage={props.canManage} />
      ) : (
        <AffiliatorsTab
          affiliates={props.affiliates}
          detail={props.detail}
          detailMissing={props.detailMissing}
          openId={props.openId}
          friendSearch={props.friendSearch}
          friendCandidates={props.friendCandidates}
          created={props.created}
        />
      )}
    </div>
  );
}
