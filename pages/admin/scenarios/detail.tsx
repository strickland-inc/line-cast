// /admin/scenarios/detail?id=。集計、基本情報、ステップ一覧（到達率、本文のプレビュー、並べ替え、編集、削除）、一括プレビュー。
import '../../../src/styles/pages/delivery.css';
import { useState } from 'react';
import type { Href } from 'void/routes';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  LinkButton,
  Notification,
  PageHeader,
  RadioGroup,
  StatCard,
  StatusBadge,
  Switch,
  TextField,
  Textarea,
} from '../../../src/ui';
import { ActionFeedback, formatDate, formatNumber, formatRate, imageUploader, MessagePreview, messageTypeLabel, useRunAction } from '../../../src/ui/delivery';
import { BulkPreviewDialog } from '../../../src/ui/delivery/scenarios/BulkPreviewDialog';
import { CONDITION_LABEL, DELIVERY_MODE_LABEL, TRIGGER_LABEL, describeTiming } from '../../../src/ui/delivery/scenarios/labels';
import { StepForm } from '../../../src/ui/delivery/scenarios/StepForm';
import type { Props } from './detail.server';

type OkProps = Extract<Props, { state: 'ok' }>;
type Step = OkProps['steps'][number];

const crumbs = [{ label: 'シナリオ配信', href: '/admin/scenarios' as Href }];

function BasicInfo({ props, run, pending }: { props: OkProps; run: ReturnType<typeof useRunAction>['run']; pending: string | null }) {
  const { scenario, viewer, tags } = props;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(scenario.name);
  const [description, setDescription] = useState(scenario.description ?? '');
  const [trigger, setTrigger] = useState<string>(scenario.triggerType);
  const [active, setActive] = useState(scenario.isActive);
  const [nameError, setNameError] = useState<string | undefined>();
  const triggerTag = tags?.find((t) => t.id === scenario.triggerTagId);

  const save = async () => {
    if (!name.trim()) return setNameError('シナリオ名を入力してください。');
    setNameError(undefined);
    const res = await run('update', '/admin/scenarios/detail?update', {
      data: { scenarioId: scenario.id, name, description, triggerType: trigger, isActive: active },
      success: '基本情報を保存しました。',
    });
    if (res) setEditing(false);
  };

  return (
    <Card
      title="基本情報"
      actions={
        viewer.canManage && !editing ? (
          <Button size="sm" variant="secondary" icon="edit" onClick={() => setEditing(true)}>
            編集
          </Button>
        ) : undefined
      }
    >
      {editing ? (
        <form
          className="lc-stack lc-stack--sm"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <TextField label="シナリオ名" required maxLength={100} value={name} error={nameError} onChange={(e) => setName(e.target.value)} />
          <Textarea label="説明" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          <RadioGroup
            label="開始条件"
            name="detail-trigger"
            inline
            value={trigger}
            onChange={setTrigger}
            options={Object.entries(TRIGGER_LABEL).map(([value, label]) => ({ value, label, disabled: value === 'tag_added' && !scenario.triggerTagId }))}
            hint="配信方式ときっかけのタグは、作成のあとは変えられません。"
          />
          <Switch label="有効" checked={active} onChange={setActive} onText="有効" offText="無効" />
          <div className="lc-delivery-actions">
            <Button type="submit" loading={pending === 'update'}>
              保存
            </Button>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              キャンセル
            </Button>
          </div>
        </form>
      ) : (
        <dl className="lc-delivery-meta">
          <dt>状態</dt>
          <dd>
            <StatusBadge tone={scenario.isActive ? 'success' : 'neutral'}>{scenario.isActive ? '有効' : '無効'}</StatusBadge>
            {scenario.lineAccountId === null && (
              <>
                {' '}
                <StatusBadge tone="warning">全アカウント共通</StatusBadge>
              </>
            )}
          </dd>
          <dt>配信方式</dt>
          <dd>{DELIVERY_MODE_LABEL[scenario.deliveryMode] ?? scenario.deliveryMode}</dd>
          <dt>開始条件</dt>
          <dd>
            {TRIGGER_LABEL[scenario.triggerType] ?? scenario.triggerType}
            {scenario.triggerType === 'tag_added' && `（タグ：${triggerTag?.name ?? scenario.triggerTagId ?? '未設定'}）`}
          </dd>
          <dt>説明</dt>
          <dd>{scenario.description || 'なし'}</dd>
          <dt>ステップ</dt>
          <dd>{props.steps.length} 件</dd>
          <dt>作成日</dt>
          <dd>{formatDate(scenario.createdAt)}</dd>
        </dl>
      )}
    </Card>
  );
}

function StepItem({
  step,
  props,
  index,
  onEdit,
  onDelete,
  onMove,
  pending,
}: {
  step: Step;
  props: OkProps;
  index: number;
  onEdit: () => void;
  onDelete: () => void;
  onMove: (dir: -1 | 1) => void;
  pending: string | null;
}) {
  const { scenario, stats, templates, tags, viewer, steps } = props;
  const reach = stats?.steps.find((r) => r.stepOrder === step.stepOrder);
  const template = templates?.find((t) => t.id === step.templateId);
  const reachTag = tags?.find((t) => t.id === step.onReachTagId);
  const conditionTag = step.conditionType?.startsWith('tag') ? tags?.find((t) => t.id === step.conditionValue) : null;
  return (
    <article className="lc-step" aria-labelledby={`step-${step.id}`}>
      <div className="lc-step__header">
        <h3 className="lc-step__title" id={`step-${step.id}`}>
          ステップ {step.stepOrder}
        </h3>
        <p className="lc-cluster lc-cluster--sm">
          <StatusBadge tone="info" icon="clock">
            {describeTiming(scenario.deliveryMode, step)}
          </StatusBadge>
          <StatusBadge>{messageTypeLabel(step.resolvedType)}</StatusBadge>
          {stats && stats.enrolledTotal > 0 && (
            <StatusBadge tone="success">
              {formatNumber(reach?.reachedCount ?? 0)}人到達・{formatRate(reach?.reachRate ?? 0)}
            </StatusBadge>
          )}
        </p>
      </div>
      {(step.templateId || step.onReachTagId || step.conditionType) && (
      <dl className="lc-delivery-meta">
        {step.templateId && (
          <>
            <dt>テンプレート</dt>
            <dd>{template ? template.name : '見つかりません（保存してある予備の本文を送ります）'}</dd>
          </>
        )}
        {step.onReachTagId && (
          <>
            <dt>届いたら付けるタグ</dt>
            <dd>{reachTag?.name ?? step.onReachTagId}</dd>
          </>
        )}
        {step.conditionType && (
          <>
            <dt>条件</dt>
            <dd>
              {CONDITION_LABEL[step.conditionType] ?? step.conditionType}：{conditionTag?.name ?? step.conditionValue}
              {step.nextStepOnFalse != null ? `。合わなければステップ ${step.nextStepOnFalse} へ` : '。合わなければ次へ'}
            </dd>
          </>
        )}
      </dl>
      )}
      <MessagePreview type={step.resolvedType} content={step.resolvedContent} label="本文" />
      {viewer.canManage && (
        <div className="lc-delivery-actions">
          <Button size="sm" variant="secondary" icon="edit" onClick={onEdit} aria-label={`ステップ ${step.stepOrder} を編集`}>
            編集
          </Button>
          <Button size="sm" variant="tertiary" onClick={() => onMove(-1)} disabled={index === 0 || pending !== null} aria-label={`ステップ ${step.stepOrder} を1つ上へ`}>
            上へ
          </Button>
          <Button size="sm" variant="tertiary" onClick={() => onMove(1)} disabled={index === steps.length - 1 || pending !== null} aria-label={`ステップ ${step.stepOrder} を1つ下へ`}>
            下へ
          </Button>
          <Button size="sm" variant="tertiary" icon="trash" onClick={onDelete} aria-label={`ステップ ${step.stepOrder} を削除`}>
            削除
          </Button>
        </div>
      )}
    </article>
  );
}

function Detail(props: OkProps) {
  const { scenario, steps, stats, viewer, templates, tags } = props;
  const { pending, error, notice, run, clear } = useRunAction();
  const [form, setForm] = useState<{ kind: 'add' } | { kind: 'edit'; stepId: string } | null>(null);
  const [deleting, setDeleting] = useState<Step | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const upload = imageUploader(run, '/admin/scenarios/detail?uploadImage');
  const orders = steps.map((s) => s.stepOrder);
  const nextOrder = (orders.length ? Math.max(...orders) : 0) + 1;

  const submitStep = async (data: Record<string, unknown>, stepId?: string) => {
    const res = await run(stepId ? 'updateStep' : 'addStep', `/admin/scenarios/detail?${stepId ? 'updateStep' : 'addStep'}`, {
      data: { ...data, scenarioId: scenario.id, stepId },
      success: stepId ? 'ステップを保存しました。' : 'ステップを追加しました。',
    });
    if (res) setForm(null);
  };

  const move = (index: number, dir: -1 | 1) => {
    const a = steps[index]!;
    const b = steps[index + dir]!;
    void run('swap', '/admin/scenarios/detail?swap', {
      data: { scenarioId: scenario.id, stepId: a.id, otherStepId: b.id },
      success: `ステップ ${a.stepOrder} とステップ ${b.stepOrder} を入れ替えました。`,
    });
  };

  const formProps = {
    mode: scenario.deliveryMode,
    nextOrder,
    stepOrders: orders,
    templates,
    tags,
    pending: pending === 'addStep' || pending === 'updateStep',
    onCancel: () => setForm(null),
    onUploadImage: upload,
  };

  return (
    <div className="lc-stack">
      <PageHeader
        title={scenario.name}
        breadcrumbs={[...crumbs, { label: scenario.name }]}
        description="ステップの配信タイミング、本文、条件を編集します。"
        actions={
          <Button variant="secondary" onClick={() => setPreviewOpen(true)} disabled={steps.length === 0}>
            一括プレビュー
          </Button>
        }
      />

      <ActionFeedback error={form ? null : error} notice={notice} onDismiss={clear} />
      {!viewer.canManage && (
        <Notification type="info" title="閲覧のみ" announce="none">
          <p>シナリオとステップの変更は、オーナーか管理者だけができます。</p>
        </Notification>
      )}
      {(stats === null || templates === null || tags === null) && (
        <Notification type="warning" title="一部の情報を読み込めませんでした" announce="none">
          <p>
            {[stats === null && '到達率', templates === null && 'テンプレート', tags === null && 'タグ'].filter(Boolean).join('、')}
            を表示できません。編集はできます。
          </p>
        </Notification>
      )}

      {stats && stats.enrolledTotal > 0 && (
        <section aria-labelledby="stats-title" className="lc-stack lc-stack--sm">
          <h2 id="stats-title" className="lc-scenario-section-title">
            登録者の状況
          </h2>
          <div className="lc-grid">
            <StatCard label="登録" value={formatNumber(stats.enrolledTotal)} unit="人" />
            <StatCard label="進行中" value={formatNumber(stats.activeNow)} unit="人" />
            <StatCard label="完了" value={formatNumber(stats.completed)} unit="人" />
            <StatCard label="一時停止" value={formatNumber(stats.paused)} unit="人" />
          </div>
        </section>
      )}

      <BasicInfo props={props} run={run} pending={pending} />

      <Card
        title="ステップ"
        actions={
          viewer.canManage && form?.kind !== 'add' ? (
            <Button size="sm" icon="plus" onClick={() => setForm({ kind: 'add' })}>
              ステップ追加
            </Button>
          ) : undefined
        }
      >
        <div className="lc-stack">
          {form && error && (
            <Notification type="error" title="ステップを保存できませんでした" headingLevel={3}>
              <p>{error}</p>
            </Notification>
          )}
          {form?.kind === 'add' && <StepForm {...formProps} onSubmit={(d) => void submitStep(d)} />}
          {steps.length === 0 && form?.kind !== 'add' ? (
            <EmptyState
              headingLevel={3}
              title="ステップがありません"
              description="ステップを足すと、登録した友だちに順に届きます。"
              action={
                viewer.canManage ? (
                  <Button icon="plus" onClick={() => setForm({ kind: 'add' })}>
                    ステップ追加
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <ol className="lc-step-list" aria-label="ステップの一覧">
              {steps.map((step, i) => (
                <li key={step.id}>
                  {form?.kind === 'edit' && form.stepId === step.id ? (
                    <StepForm {...formProps} step={step} onSubmit={(d) => void submitStep(d, step.id)} />
                  ) : (
                    <StepItem
                      step={step}
                      props={props}
                      index={i}
                      pending={pending}
                      onEdit={() => setForm({ kind: 'edit', stepId: step.id })}
                      onDelete={() => setDeleting(step)}
                      onMove={(dir) => move(i, dir)}
                    />
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </Card>

      <BulkPreviewDialog open={previewOpen} onClose={() => setPreviewOpen(false)} scenarioId={scenario.id} run={run} />

      <ConfirmDialog
        open={deleting !== null}
        title="このステップを削除しますか？"
        confirmLabel="削除する"
        danger
        pending={pending === 'deleteStep'}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const res = await run('deleteStep', '/admin/scenarios/detail?deleteStep', {
            data: { scenarioId: scenario.id, stepId: deleting.id },
            success: `ステップ ${deleting.stepOrder} を削除しました。`,
          });
          if (res) setDeleting(null);
        }}
      >
        <p>ステップ {deleting?.stepOrder} を削除します。この操作は取り消せません。</p>
      </ConfirmDialog>
    </div>
  );
}

export default function ScenarioDetailPage(props: Props) {
  if (props.state === 'missing-id' || props.state === 'not-found') {
    return (
      <div className="lc-stack">
        <PageHeader title="シナリオの詳細" breadcrumbs={[...crumbs, { label: '詳細' }]} />
        <EmptyState
          icon="error"
          title={props.state === 'missing-id' ? 'シナリオが指定されていません' : 'シナリオが見つかりません'}
          description={props.state === 'missing-id' ? '一覧から開くシナリオを選んでください。' : '削除されたか、URL が違います。'}
          action={<LinkButton href="/admin/scenarios">シナリオの一覧へ</LinkButton>}
        />
      </div>
    );
  }
  return <Detail {...props} />;
}
