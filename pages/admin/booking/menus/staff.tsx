// /admin/booking/menus/staff。メニューごとに、各スタッフが提供するかと、所要時間・料金の上書きをまとめて編集する。
import '../../../../src/styles/pages/booking.css';
import '../../../../src/styles/pages/booking-staff.css';
import type { Href } from 'void/routes';
import { EmptyState, ErrorState } from '../../../../src/ui/feedback';
import { LinkButton } from '../../../../src/ui/Button';
import { PageHeader } from '../../../../src/ui/layout';
import { NoAccountState } from '../../../../src/ui/booking/NoAccountState';
import { MenuStaffForm } from '../../../../src/ui/booking/MenuStaffForm';
import { formatYen } from '../../../../src/ui/booking/format';
import type { Props } from './staff.server';

const MENUS: Href = '/admin/booking/menus' as Href;
const STAFF: Href = '/admin/booking/staff' as Href;

function Body(props: Props) {
  switch (props.status) {
    case 'no-account':
      return <NoAccountState what="メニュー" />;
    case 'forbidden':
      return <ErrorState title="このアカウントは操作できません" description="サイドバーで、操作できるアカウントを選んでください。" />;
    case 'no-menu':
      return (
        <EmptyState
          title="メニューが選ばれていません"
          description="メニューの一覧から「スタッフ割当」を選んでください。"
          action={<LinkButton href={MENUS}>メニューの一覧へ</LinkButton>}
        />
      );
    case 'not-found':
      return (
        <EmptyState
          title="メニューが見つかりません"
          description="このアカウントに、指定のメニューはありません。サイドバーで選んでいるアカウントを確かめるか、メニューの一覧から開き直してください。"
          action={<LinkButton href={MENUS}>メニューの一覧へ</LinkButton>}
        />
      );
    case 'load-error':
      return <ErrorState title="スタッフの設定を読み込めませんでした" description="しばらくしてから、もう一度お試しください。" />;
    case 'ok':
      return props.rows.length === 0 ? (
        <EmptyState
          title="スタッフがいません"
          description="先に「予約のスタッフ」でスタッフを登録してください。"
          action={<LinkButton href={STAFF}>予約のスタッフへ</LinkButton>}
        />
      ) : (
        <MenuStaffForm key={`${props.account.id}:${props.menu.id}`} menu={props.menu} rows={props.rows} />
      );
  }
}

export default function MenuStaffPage(props: Props) {
  const menu = props.status === 'ok' ? props.menu : null;
  return (
    <div className="lc-stack">
      <PageHeader
        title="スタッフ割当"
        breadcrumbs={[{ label: 'メニュー', href: MENUS }, { label: 'スタッフ割当' }]}
        description={
          menu
            ? `「${menu.name}」を提供するスタッフと、スタッフごとの所要時間・料金の上書きを、まとめて編集します。`
            : 'メニューを提供するスタッフと、スタッフごとの所要時間・料金の上書きを、まとめて編集します。'
        }
        meta={
          menu ? (
            <>
              基本の設定: {menu.duration_minutes}分
              {menu.buffer_after_minutes > 0 ? `（後バッファ ${menu.buffer_after_minutes}分）` : ''}、{formatYen(menu.base_price) || '0円'}
              {menu.is_active === 1 ? '' : '。このメニューは無効です（お客様の予約画面には出ません）'}
              {props.account ? `　対象のアカウント: ${props.account.name}` : ''}
            </>
          ) : props.account ? (
            `対象のアカウント: ${props.account.name}`
          ) : undefined
        }
      />
      <Body {...props} />
    </div>
  );
}
