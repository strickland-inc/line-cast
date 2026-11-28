// /admin/webinars/new。ウェビナーを作る。保存すると編集画面へ移る。
import '../../../src/styles/pages/delivery.css';
import type { Href } from 'void/routes';
import { PageHeader } from '../../../src/ui';
import { useRunAction } from '../../../src/ui/delivery';
import { WebinarForm } from '../../../src/ui/delivery/webinars';

export default function NewWebinarPage() {
  const { pending, error, run } = useRunAction();
  return (
    <div className="lc-stack">
      <PageHeader
        title="新しいウェビナー"
        breadcrumbs={[{ label: 'オートウェビナー', href: '/admin/webinars' as Href }, { label: '新しいウェビナー' }]}
        description="作成したあと、編集画面で動画のアップロードと CTA を設定します。"
      />
      <WebinarForm
        submitLabel="作成する"
        pending={pending === 'create'}
        error={error}
        onSubmit={(value) => void run('create', '/admin/webinars/new?create', { data: { ...value } })}
      />
    </div>
  );
}
