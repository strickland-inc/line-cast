// リッチメニューの領域の幾何とキー操作（純粋な関数）。
import { describe, expect, it } from 'vite-plus/test';
import {
  clampRect,
  defaultRect,
  describeRect,
  moveRect,
  rectFromPoints,
  resizeRect,
  setRectField,
  snapMovedRect,
  snapResizedRect,
  snapTargets,
  snapValue,
  IMAGE_DIMENSIONS,
} from '../../../src/ui/delivery/rich-menus/geometry';
import { areaKeyCommand } from '../../../src/ui/delivery/rich-menus/keyboard';
import { draftToPayload, nextTempPageId, pagesReferencing, validateForPublish, validatePayload, type Draft } from '../../../src/ui/delivery/rich-menus/model';
import { TEMPLATES, templateToAreas } from '../../../src/ui/delivery/rich-menus/templates';

const L = IMAGE_DIMENSIONS.large;
const C = IMAGE_DIMENSIONS.compact;

describe('clampRect と moveRect', () => {
  it('画像の中に収め、最小 20px を守り、整数にする', () => {
    expect(clampRect({ x: -50, y: 5000, width: 3000, height: 3 }, L)).toEqual({ x: 0, y: 1666, width: 2500, height: 20 });
    expect(clampRect({ x: 10.6, y: 0.4, width: 99.5, height: 40 }, C)).toEqual({ x: 11, y: 0, width: 100, height: 40 });
    expect(clampRect({ x: Number.NaN, y: 0, width: Number.NaN, height: 50 }, C)).toEqual({ x: 0, y: 0, width: 20, height: 50 });
  });
  it('動かしても端で止まる', () => {
    expect(moveRect({ x: 2400, y: 10, width: 100, height: 100 }, 500, -500, L)).toEqual({ x: 2400, y: 0, width: 100, height: 100 });
  });
});

describe('resizeRect', () => {
  const r = { x: 100, y: 100, width: 200, height: 200 };
  it('右下の角は左上を動かさずに広げる', () => {
    expect(resizeRect(r, 'se', 50, 30, L)).toEqual({ x: 100, y: 100, width: 250, height: 230 });
  });
  it('左上の角は右下を動かさない。最小で止まる', () => {
    expect(resizeRect(r, 'nw', 500, 500, L)).toEqual({ x: 280, y: 280, width: 20, height: 20 });
  });
  it('辺は 1 方向だけ。画像の外へは出ない', () => {
    expect(resizeRect(r, 'e', 99999, 99999, L)).toEqual({ x: 100, y: 100, width: 2400, height: 200 });
    expect(resizeRect(r, 'w', -99999, 0, L)).toEqual({ x: 0, y: 100, width: 300, height: 200 });
  });
});

describe('吸着', () => {
  it('近い目標だけに寄る', () => {
    expect(snapValue(1245, [0, 1250, 2500])).toBe(1250);
    expect(snapValue(1200, [0, 1250, 2500])).toBe(1200);
  });
  it('動かした領域は、画像の端と別の領域の端へ寄る', () => {
    const targets = snapTargets([{ x: 0, y: 0, width: 1250, height: 843 }], L);
    expect(snapMovedRect({ x: 1255, y: 5, width: 600, height: 300 }, targets, L)).toEqual({ x: 1250, y: 0, width: 600, height: 300 });
    expect(snapMovedRect({ x: 1895, y: 100, width: 600, height: 300 }, targets, L)).toMatchObject({ x: 1900 });
  });
  it('大きさを変えた領域は、動かした辺だけが寄る', () => {
    const targets = snapTargets([], L);
    expect(snapResizedRect({ x: 100, y: 100, width: 2395, height: 200 }, 'e', targets, L)).toEqual({ x: 100, y: 100, width: 2400, height: 200 });
  });
});

describe('rectFromPoints と defaultRect と setRectField', () => {
  it('ドラッグの 2 点から長方形を作る。小さければ null', () => {
    expect(rectFromPoints({ x: 300, y: 300 }, { x: 100, y: 120 }, L)).toEqual({ x: 100, y: 120, width: 200, height: 180 });
    expect(rectFromPoints({ x: 10, y: 10 }, { x: 15, y: 400 }, L)).toBeNull();
    expect(rectFromPoints({ x: -100, y: 0 }, { x: 99999, y: 99999 }, C)).toEqual({ x: 0, y: 0, width: 2500, height: 843 });
  });
  it('既定の領域は画像に収まり、数に応じてずれる', () => {
    expect(defaultRect(0, L)).toEqual({ x: 0, y: 0, width: 500, height: 400 });
    expect(defaultRect(2, C)).toEqual({ x: 100, y: 100, width: 500, height: 400 });
  });
  it('数値の欄の変更は画像の中に収まる', () => {
    expect(setRectField({ x: 0, y: 0, width: 100, height: 100 }, 'x', 9999, L)).toMatchObject({ x: 2400 });
    expect(setRectField({ x: 2000, y: 0, width: 100, height: 100 }, 'width', 900, L)).toMatchObject({ x: 1600, width: 900 });
  });
  it('読み上げの文', () => {
    expect(describeRect(1, { x: 0, y: 843, width: 1250, height: 843 })).toBe('領域 2：x 0, y 843, 幅 1250, 高さ 843');
  });
});

describe('areaKeyCommand', () => {
  const r = { x: 100, y: 100, width: 200, height: 200 };
  it('矢印で 10px、Shift で 50px 動く', () => {
    expect(areaKeyCommand({ key: 'ArrowRight' }, r, L)).toEqual({ type: 'update', kind: 'move', rect: { ...r, x: 110 } });
    expect(areaKeyCommand({ key: 'ArrowUp', shiftKey: true }, r, L)).toEqual({ type: 'update', kind: 'move', rect: { ...r, y: 50 } });
  });
  it('Alt + 矢印で大きさが変わる', () => {
    expect(areaKeyCommand({ key: 'ArrowRight', altKey: true }, r, L)).toEqual({ type: 'update', kind: 'resize', rect: { ...r, width: 210 } });
    expect(areaKeyCommand({ key: 'ArrowUp', altKey: true, shiftKey: true }, r, L)).toEqual({ type: 'update', kind: 'resize', rect: { ...r, height: 150 } });
  });
  it('端と最小で止まる', () => {
    expect(areaKeyCommand({ key: 'ArrowLeft' }, { ...r, x: 0 }, L)).toMatchObject({ rect: { x: 0 } });
    expect(areaKeyCommand({ key: 'ArrowLeft', altKey: true }, { ...r, width: 25 }, L)).toMatchObject({ rect: { width: 20 } });
  });
  it('Delete、Backspace、Escape と、無関係なキー', () => {
    expect(areaKeyCommand({ key: 'Delete' }, r, L)).toEqual({ type: 'delete' });
    expect(areaKeyCommand({ key: 'Backspace' }, r, L)).toEqual({ type: 'delete' });
    expect(areaKeyCommand({ key: 'Escape' }, r, L)).toEqual({ type: 'deselect' });
    expect(areaKeyCommand({ key: 'a' }, r, L)).toBeNull();
    expect(areaKeyCommand({ key: 'ArrowLeft', metaKey: true }, r, L)).toBeNull();
  });
});

describe('テンプレートと下書き', () => {
  it('7 種で、2×3 は 6 領域が画像を隙間なく埋める', () => {
    expect(TEMPLATES.map((t) => t.key)).toEqual(['large-2x3', 'large-3x1', 'large-2x2', 'large-1plus2', 'large-empty', 'compact-3x1', 'compact-empty']);
    const area = TEMPLATES[0]!.areas.reduce((sum, a) => sum + a.width * a.height, 0);
    expect(area).toBe(2500 * 1686);
    expect(templateToAreas(TEMPLATES[3]!)).toHaveLength(3);
    expect(templateToAreas(TEMPLATES[4]!)).toEqual([]);
  });

  const draft: Draft = {
    name: ' 案内 ',
    chatBarText: 'メニュー',
    selected: true,
    pages: [
      { id: 'p1', saved: true, name: 'ページ 1', imageKey: 'rich-menus/a/b.png', areas: [{ id: 'x', x: 0, y: 0, width: 100, height: 100, actionType: 'richmenuswitch', actionData: { targetPageId: 'p2', junk: 1 } }] },
      { id: 'tmp-1', saved: false, name: 'ページ 2', imageKey: null, areas: [] },
    ],
  };
  it('保存の形では、仮のページに id を付けず、動作は種類の項目だけにする', () => {
    const p = draftToPayload(draft);
    expect(p.name).toBe('案内');
    expect(p.pages[0]).toMatchObject({ id: 'p1', orderIndex: 0 });
    expect(p.pages[0]!.areas[0]!.actionData).toEqual({ targetPageId: 'p2' });
    expect(p.pages[1]).not.toHaveProperty('id');
    expect(nextTempPageId(draft.pages)).toBe('tmp-2');
  });
  it('切り替えの行き先になっているページを数える', () => {
    expect(pagesReferencing(draft, 'p2')).toEqual(['ページ 1']);
    expect(pagesReferencing(draft, 'p1')).toEqual([]);
  });
  it('保存の検査: 未保存のページへの切り替えと、はみ出しを断る', () => {
    const errors = validatePayload(draftToPayload({ ...draft, pages: [{ ...draft.pages[0]!, areas: [{ ...draft.pages[0]!.areas[0]!, actionData: { targetPageId: 'tmp-1' }, x: 2450 }] }] }), 'large', new Set(['p1']));
    expect(errors.some((e) => e.includes('保存済みのページから選んで'))).toBe(true);
    expect(errors.some((e) => e.includes('はみ出して'))).toBe(true);
  });
  it('登録の検査: 画像、領域、動作の中身', () => {
    const errors = validateForPublish(draft);
    expect(errors).toContain('ページ 2 に画像がありません。画像を選んでください。');
    expect(errors.some((e) => e.includes('ページ 2 に領域がありません'))).toBe(true);
    expect(validateForPublish({ ...draft, pages: [{ ...draft.pages[0]!, areas: [{ ...draft.pages[0]!.areas[0]!, actionType: 'uri', actionData: { uri: 'javascript:1' } }] }] })[0]).toContain('URL');
  });
});
