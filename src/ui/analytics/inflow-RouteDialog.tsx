// リファラルリンク（流入経路）の作成・編集・未登録の ref の登録のダイアログ。
// 上書きモードで起動シナリオも即時 push も無いときは、保存の前に「配信されない設定です」を出し、
// 「それでも保存」を押したときだけ保存する（主の保存ボタンを2回押しても抜けられない）。
import { useState, type FormEvent } from 'react';
import { Button } from '../Button';
import { Dialog } from '../Dialog';
import { Notification } from '../feedback';
import { Checkbox, Select, TextField } from '../form';
import { useServerAction } from './useServerAction';

export interface RouteDraft {
  id: string | null;
  name: string;
  refCode: string;
  tagId: string | null;
  poolId: string | null;
  scenarioId: string | null;
  introTemplateId: string | null;
  runAccountFriendAddScenarios: boolean;
}

export interface RouteDialogOptions {
  tags: Array<{ id: string; name: string }>;
  scenarios: Array<{ id: string; name: string }>;
  templates: Array<{ id: string; name: string }>;
  pools: Array<{ id: string; name: string; slug: string; members: Array<{ accountName: string }> }>;
}

export interface RouteDialogProps {
  open: boolean;
  /** 'create': 新規、'edit': 編集、'register': 未登録の ref の登録（ref_code は変えられない） */
  mode: 'create' | 'edit' | 'register';
  initial: RouteDraft;
  options: RouteDialogOptions;
  onClose: () => void;
  onSaved: (name: string) => void;
}

const TITLES = { create: '新規リファラルリンク', edit: 'リファラルリンク編集', register: '未登録の ref を登録' } as const;
const NONE = '— 設定なし —';

export function poolLabel(pool: RouteDialogOptions['pools'][number]): string {
  const members = pool.members.length === 0 ? '（アカウント未所属）' : `— ${pool.members.map((m) => m.accountName).join(', ')}`;
  return `${pool.name}${pool.slug === 'main' ? '（既定）' : ''} ${members}`;
}

export function RouteDialog({ open, mode, initial, options, onClose, onSaved }: RouteDialogProps) {
  const save = useServerAction();
  const [draft, setDraft] = useState<RouteDraft>(initial);
  const [warning, setWarning] = useState(false);
  const set = <K extends keyof RouteDraft>(key: K, value: RouteDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setWarning(false);
  };

  const doSave = async () => {
    const ok = await save.run('/admin/inflow-links?save', { ...draft });
    if (ok) onSaved(draft.name.trim());
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nothingDelivers = !draft.runAccountFriendAddScenarios && !draft.scenarioId && !draft.introTemplateId;
    if (nothingDelivers) {
      setWarning(true);
      return;
    }
    await doSave();
  };

  const close = () => {
    if (!save.pending) onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={TITLES[mode]}
      description="流入後の送り先と自動処理を設定します。"
      size="lg"
    >
      <form className="lc-an-form" onSubmit={onSubmit} noValidate>
        {save.error && (
          <Notification type="error" title="保存できませんでした" headingLevel={3}>
            <p>{save.error}</p>
          </Notification>
        )}
        <div className="lc-an-form__grid">
          <TextField
            label="名前（運用用ラベル）"
            required
            placeholder="例: YouTube 動画概要欄"
            value={draft.name}
            onChange={(e) => set('name', e.target.value)}
            error={save.fieldErrors.name}
            autoComplete="off"
          />
          <TextField
            label="ref_code（URL に出る識別子）"
            required
            placeholder="例: youtube"
            value={draft.refCode}
            onChange={(e) => set('refCode', e.target.value)}
            readOnly={mode === 'register'}
            hint={
              mode === 'register'
                ? '流入実績を引き継ぐため、ref_code は変えられません。'
                : '公開 URL の末尾になります。空白と / ? # % \\ は使えません。'
            }
            error={save.fieldErrors.refCode}
            autoComplete="off"
            spellCheck={false}
            className="lc-an-mono-field"
          />
        </div>
        <div className="lc-an-form__grid">
          <Select
            label="自動付与タグ（任意）"
            hint="友だち追加時にこのタグを自動付与します。タグが無いときは先にタグ管理で作成してください。"
            placeholder={NONE}
            options={options.tags.map((t) => ({ value: t.id, label: t.name }))}
            value={draft.tagId ?? ''}
            onChange={(e) => set('tagId', e.target.value || null)}
            error={save.fieldErrors.tagId}
          />
          <Select
            label="送り先 Pool"
            hint="未設定のときは、実行時に既定の Pool（slug が main）か URL の ?pool= で振り分けます。"
            placeholder="未設定"
            options={options.pools.map((p) => ({ value: p.id, label: poolLabel(p) }))}
            value={draft.poolId ?? ''}
            onChange={(e) => set('poolId', e.target.value || null)}
            error={save.fieldErrors.poolId}
          />
          <Select
            label="起動シナリオ（任意）"
            placeholder={NONE}
            options={options.scenarios.map((s) => ({ value: s.id, label: s.name }))}
            value={draft.scenarioId ?? ''}
            onChange={(e) => set('scenarioId', e.target.value || null)}
            error={save.fieldErrors.scenarioId}
          />
          <Select
            label="即時 push テンプレ（任意）"
            placeholder={NONE}
            options={options.templates.map((t) => ({ value: t.id, label: t.name }))}
            value={draft.introTemplateId ?? ''}
            onChange={(e) => set('introTemplateId', e.target.value || null)}
            error={save.fieldErrors.introTemplateId}
          />
        </div>
        <Checkbox
          label="アカウント標準の友だち追加時設定も実行する（並走モード）"
          hint="オフにすると上書きモードになり、アカウント標準のシナリオは止まって、このリンクの設定だけが流れます。"
          checked={draft.runAccountFriendAddScenarios}
          onChange={(e) => set('runAccountFriendAddScenarios', e.target.checked)}
          error={save.fieldErrors.runAccountFriendAddScenarios}
        />
        {warning && (
          <Notification
            type="warning"
            title="配信されない設定です"
            headingLevel={3}
            actions={
              <Button variant="secondary" onClick={() => void doSave()} loading={save.pending}>
                それでも保存
              </Button>
            }
          >
            <p>上書きモードで、起動シナリオも即時 push も設定していません。このリンクで友だち追加した人には何も届きません。続行しますか?</p>
          </Notification>
        )}
        <div className="lc-an-form__actions">
          <Button variant="secondary" onClick={close}>
            キャンセル
          </Button>
          <Button type="submit" loading={save.pending && !warning}>
            {mode === 'create' ? '作成する' : mode === 'register' ? '登録する' : '保存する'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
