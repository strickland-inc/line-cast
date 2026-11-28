// 選んだ領域の位置と大きさ（数値）と、タップしたときの動作。
import { useEffect, useState } from 'react';
import { Select, TextField } from '../../form';
import { IMAGE_DIMENSIONS, MIN_AREA, setRectField, type MenuSize, type Rect, type RectField } from './geometry';
import { ACTION_LABEL, emptyActionData, TEXT_MAX, URI_MAX, type ActionType, type EditorArea } from './model';

export interface AreaPropertiesProps {
  area: EditorArea;
  index: number;
  size: MenuSize;
  /** 切り替え先に選べるページ（保存済みのページだけ） */
  targets: Array<{ id: string; name: string }>;
  onChange: (next: EditorArea) => void;
  disabled?: boolean;
}

function NumberField({ label, value, disabled, hint, onCommit }: { label: string; value: number; disabled?: boolean; hint?: string; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number.parseInt(text, 10);
    if (Number.isFinite(n)) onCommit(n);
    else setText(String(value));
  };
  return (
    <TextField
      label={label}
      type="number"
      inputMode="numeric"
      value={text}
      disabled={disabled}
      hint={hint}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

export function AreaProperties({ area, index, size, targets, onChange, disabled }: AreaPropertiesProps) {
  const dims = IMAGE_DIMENSIONS[size];
  const set = (field: RectField, value: number) => {
    const rect: Rect = setRectField(area, field, value, dims);
    onChange({ ...area, ...rect });
  };
  const data = area.actionData;
  const setData = (patch: Record<string, unknown>) => onChange({ ...area, actionData: { ...data, ...patch } });
  const text = (key: string) => (typeof data[key] === 'string' ? (data[key] as string) : '');
  const id = `rm-prop-${area.id}`;
  return (
    <div className="lc-stack lc-stack--sm" data-testid="area-properties">
      <h3 className="lc-rm-list__title">領域 {index + 1} の設定</h3>
      <div className="lc-rm-fields">
        <NumberField label="x（左からの位置）" value={area.x} disabled={disabled} onCommit={(v) => set('x', v)} />
        <NumberField label="y（上からの位置）" value={area.y} disabled={disabled} onCommit={(v) => set('y', v)} />
        <NumberField label="幅" value={area.width} disabled={disabled} hint={`${MIN_AREA} 以上、${dims.width} 以下`} onCommit={(v) => set('width', v)} />
        <NumberField label="高さ" value={area.height} disabled={disabled} hint={`${MIN_AREA} 以上、${dims.height} 以下`} onCommit={(v) => set('height', v)} />
      </div>
      <Select
        label="タップしたときの動作"
        value={area.actionType}
        disabled={disabled}
        options={(Object.keys(ACTION_LABEL) as ActionType[]).map((t) => ({ value: t, label: ACTION_LABEL[t] }))}
        onChange={(e) => {
          const next = e.target.value as ActionType;
          onChange({ ...area, actionType: next, actionData: emptyActionData(next) });
        }}
      />
      {area.actionType === 'uri' && (
        <TextField label="開く URL" type="url" value={text('uri')} maxLength={URI_MAX} disabled={disabled} placeholder="https://" hint="友だちごとの計測が要るときは、リンク計測の URL を使います。" onChange={(e) => setData({ uri: e.target.value })} />
      )}
      {area.actionType === 'message' && (
        <TextField label="送るテキスト" value={text('text')} maxLength={TEXT_MAX} disabled={disabled} onChange={(e) => setData({ text: e.target.value })} />
      )}
      {area.actionType === 'postback' && (
        <>
          <TextField label="ポストバックの data" value={text('data')} maxLength={TEXT_MAX} disabled={disabled} onChange={(e) => setData({ data: e.target.value })} />
          <TextField label="トークに表示する文字（任意）" value={text('displayText')} maxLength={TEXT_MAX} disabled={disabled} onChange={(e) => setData({ displayText: e.target.value })} />
        </>
      )}
      {area.actionType === 'richmenuswitch' && (
        <Select
          id={`${id}-target`}
          label="切り替え先のページ"
          value={text('targetPageId')}
          disabled={disabled}
          placeholder="選んでください"
          hint={targets.length < 2 ? 'ページを足して下書き保存すると、切り替え先に選べます。保存済みのページだけ選べます。' : '保存済みのページだけ選べます。'}
          options={targets.map((t) => ({ value: t.id, label: t.name }))}
          onChange={(e) => setData({ targetPageId: e.target.value })}
        />
      )}
    </div>
  );
}
