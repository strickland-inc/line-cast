// 領域の編集。画像の上のキャンバス（マウスで描く、動かす、大きさを変える）と、
// キーボードだけで同じことができる領域の一覧（Tab で選び、矢印で動かし、Alt + 矢印で大きさを変え、Delete で消し、Escape で選択を外す）。
// 変更は読み上げ用の領域（role="status"）に「領域 2：x 0, y 843, 幅 1250, 高さ 843」の形で知らせる。
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Button } from '../../Button';
import { cx } from '../../cx';
import {
  areaName,
  defaultRect,
  describeRect,
  HANDLES,
  IMAGE_DIMENSIONS,
  MAX_AREAS,
  rectFromPoints,
  resizeRect,
  snapMovedRect,
  snapResizedRect,
  snapTargets,
  moveRect,
  type Handle,
  type MenuSize,
  type Point,
  type Rect,
} from './geometry';
import { areaKeyCommand } from './keyboard';
import { emptyActionData, nextAreaId, type EditorArea } from './model';

export interface AreaEditorProps {
  size: MenuSize;
  imageUrl: string | null;
  imageAlt: string;
  areas: EditorArea[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onAreasChange: (areas: EditorArea[]) => void;
  /** プレビュー中は、領域を押すと動作を知らせる（編集はしない） */
  preview?: boolean;
  onPreviewAction?: (area: EditorArea, index: number) => void;
  disabled?: boolean;
}

type Drag =
  | { kind: 'create'; start: Point }
  | { kind: 'move'; id: string; origin: Rect; start: Point }
  | { kind: 'resize'; id: string; origin: Rect; start: Point; handle: Handle };

const HANDLE_LABEL: Record<Handle, string> = {
  n: '上辺', s: '下辺', e: '右辺', w: '左辺', ne: '右上の角', nw: '左上の角', se: '右下の角', sw: '左下の角',
};

export function AreaEditor({ size, imageUrl, imageAlt, areas, selectedId, onSelect, onAreasChange, preview = false, onPreviewAction, disabled = false }: AreaEditorProps) {
  const dims = IMAGE_DIMENSIONS[size];
  const canvasRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [creating, setCreating] = useState<Rect | null>(null);
  const [message, setMessage] = useState('');
  const latest = useRef({ areas, onAreasChange, dims, onSelect });
  latest.current = { areas, onAreasChange, dims, onSelect };
  const editable = !preview && !disabled;

  const replace = (id: string, rect: Rect) =>
    latest.current.onAreasChange(latest.current.areas.map((a) => (a.id === id ? { ...a, ...rect } : a)));

  const toPoint = (e: { clientX: number; clientY: number }): Point => {
    const box = canvasRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return { x: 0, y: 0 };
    return { x: ((e.clientX - box.left) / box.width) * dims.width, y: ((e.clientY - box.top) / box.height) * dims.height };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const { areas: list, dims: d } = latest.current;
      const p = toPointLatest(e);
      if (drag.kind === 'create') {
        setCreating(rectFromPoints(drag.start, p, d, 1));
        return;
      }
      const targets = snapTargets(list.filter((a) => a.id !== drag.id), d);
      const dx = p.x - drag.start.x;
      const dy = p.y - drag.start.y;
      if (drag.kind === 'move') replace(drag.id, snapMovedRect(moveRect(drag.origin, dx, dy, d), targets, d));
      else replace(drag.id, snapResizedRect(resizeRect(drag.origin, drag.handle, dx, dy, d), drag.handle, targets, d));
    };
    const onUp = (e: PointerEvent) => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (!drag) return;
      const { areas: list, dims: d } = latest.current;
      if (drag.kind === 'create') {
        setCreating(null);
        const rect = rectFromPoints(drag.start, toPointLatest(e), d);
        if (rect && list.length < MAX_AREAS) addArea(rect);
        return;
      }
      const index = list.findIndex((a) => a.id === drag.id);
      const area = list[index];
      if (area) setMessage(describeRect(index, area));
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toPointLatest(e: { clientX: number; clientY: number }): Point {
    const box = canvasRef.current?.getBoundingClientRect();
    const d = latest.current.dims;
    if (!box || box.width === 0) return { x: 0, y: 0 };
    return { x: ((e.clientX - box.left) / box.width) * d.width, y: ((e.clientY - box.top) / box.height) * d.height };
  }

  function addArea(rect: Rect) {
    const list = latest.current.areas;
    const id = nextAreaId(list);
    latest.current.onAreasChange([...list, { id, ...rect, actionType: 'message', actionData: emptyActionData('message') }]);
    latest.current.onSelect(id);
    setMessage(`${describeRect(list.length, rect)}を追加しました。`);
  }

  function remove(id: string) {
    const index = areas.findIndex((a) => a.id === id);
    if (index < 0) return;
    onAreasChange(areas.filter((a) => a.id !== id));
    onSelect(null);
    setMessage(`${areaName(index)}を削除しました。`);
    addRef.current?.focus();
  }

  function onAreaKey(e: KeyboardEvent<HTMLElement>, area: EditorArea, index: number) {
    if (!editable) return;
    const cmd = areaKeyCommand(e, area, dims);
    if (!cmd) return;
    e.preventDefault();
    if (cmd.type === 'delete') remove(area.id);
    else if (cmd.type === 'deselect') {
      onSelect(null);
      setMessage('選択を外しました。');
    } else {
      replace(area.id, cmd.rect);
      setMessage(describeRect(index, cmd.rect));
    }
  }

  function activate(area: EditorArea, index: number) {
    if (preview) onPreviewAction?.(area, index);
    else {
      onSelect(area.id);
      setMessage(`${describeRect(index, area)}を選びました。`);
    }
  }

  function startMove(e: ReactPointerEvent, area: EditorArea) {
    e.stopPropagation();
    if (!editable) return;
    onSelect(area.id);
    dragRef.current = { kind: 'move', id: area.id, origin: { x: area.x, y: area.y, width: area.width, height: area.height }, start: toPoint(e) };
  }

  function startResize(e: ReactPointerEvent, area: EditorArea, handle: Handle) {
    e.stopPropagation();
    if (!editable) return;
    onSelect(area.id);
    dragRef.current = { kind: 'resize', id: area.id, handle, origin: { x: area.x, y: area.y, width: area.width, height: area.height }, start: toPoint(e) };
  }

  function startCreate(e: ReactPointerEvent) {
    if (!editable || e.target !== e.currentTarget) return;
    onSelect(null);
    if (areas.length >= MAX_AREAS) return;
    dragRef.current = { kind: 'create', start: toPoint(e) };
  }

  const pct = (value: number, total: number) => `${(value / total) * 100}%`;
  const box = (r: Rect) => ({ left: pct(r.x, dims.width), top: pct(r.y, dims.height), width: pct(r.width, dims.width), height: pct(r.height, dims.height) });

  return (
    <div className="lc-rm-editor">
      <div
        ref={canvasRef}
        className={cx('lc-rm-canvas', !editable && 'lc-rm-canvas--locked')}
        style={{ aspectRatio: `${dims.width} / ${dims.height}` }}
        onPointerDown={startCreate}
        data-testid="rm-canvas"
      >
        {imageUrl ? <img className="lc-rm-canvas__image" src={imageUrl} alt={imageAlt} draggable={false} /> : <p className="lc-rm-canvas__empty">画像がまだありません。右の「画像を選ぶ」から追加してください。</p>}
        {areas.map((area, i) => {
          const selected = area.id === selectedId;
          return (
            <button
              key={area.id}
              type="button"
              tabIndex={-1}
              className={cx('lc-rm-area', selected && 'lc-rm-area--selected', preview && 'lc-rm-area--preview')}
              style={box(area)}
              aria-label={`${describeRect(i, area)}`}
              aria-pressed={preview ? undefined : selected}
              onPointerDown={(e) => startMove(e, area)}
              onClick={() => activate(area, i)}
              onKeyDown={(e) => onAreaKey(e, area, i)}
            >
              <span className="lc-rm-area__name" aria-hidden="true">{areaName(i)}</span>
              {selected && editable && HANDLES.map((h) => (
                <span key={h} className={`lc-rm-handle lc-rm-handle--${h}`} data-handle={h} title={HANDLE_LABEL[h]} aria-hidden="true" onPointerDown={(e) => startResize(e, area, h)} />
              ))}
            </button>
          );
        })}
        {creating && <div className="lc-rm-area lc-rm-area--drawing" style={box(creating)} aria-hidden="true" />}
      </div>

      <div className="lc-rm-toolbar">
        <Button ref={addRef} icon="plus" variant="secondary" size="sm" disabled={!editable || areas.length >= MAX_AREAS} onClick={() => addArea(defaultRect(areas.length, dims))}>
          領域を追加
        </Button>
        <p className="lc-rm-toolbar__hint">
          {areas.length >= MAX_AREAS ? `領域は ${MAX_AREAS} 個までです。` : `領域 ${areas.length} 個（上限 ${MAX_AREAS}）。画像の空いた所をドラッグしても追加できます。`}
        </p>
      </div>

      <section aria-labelledby="rm-area-list-title" className="lc-rm-list">
        <h3 className="lc-rm-list__title" id="rm-area-list-title">領域の一覧</h3>
        <p className="lc-rm-list__hint">
          Tab で領域を選び、矢印キーで 10px ずつ動かします（Shift を足すと 50px）。Alt + 矢印キーで大きさを変えます。Delete で削除、Escape で選択を外します。
        </p>
        {areas.length === 0 ? (
          <p>領域がありません。「領域を追加」を押してください。</p>
        ) : (
          <ul className="lc-rm-list__items">
            {areas.map((area, i) => (
              <li key={area.id}>
                <button
                  type="button"
                  className={cx('lc-rm-list__item', area.id === selectedId && 'lc-rm-list__item--selected')}
                  aria-pressed={preview ? undefined : area.id === selectedId}
                  onClick={() => activate(area, i)}
                  onKeyDown={(e) => onAreaKey(e, area, i)}
                >
                  {describeRect(i, area)}
                </button>
              </li>
            ))}
          </ul>
        )}
        {selectedId && editable && (
          <Button variant="tertiary" size="sm" icon="trash" onClick={() => remove(selectedId)}>
            選んだ領域を削除
          </Button>
        )}
      </section>
      <p className="lc-visually-hidden" role="status" aria-live="polite">{message}</p>
    </div>
  );
}

