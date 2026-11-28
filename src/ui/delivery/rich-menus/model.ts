// 編集画面の下書きの形と、保存の形への変換、入力の検査。画面と action の両方が同じ検査を使う。
import { IMAGE_DIMENSIONS, MAX_AREAS, MIN_AREA, type MenuSize, type Rect } from './geometry';

export type ActionType = 'uri' | 'message' | 'postback' | 'richmenuswitch';

export const ACTION_LABEL: Record<ActionType, string> = {
  uri: 'URL を開く',
  message: 'テキストを送る',
  postback: 'ポストバック',
  richmenuswitch: 'ページを切り替える',
};

export const NAME_MAX = 100;
export const CHAT_BAR_MAX = 14;
export const TEXT_MAX = 300;
export const URI_MAX = 1000;

/** loader と action が返すグループの形（GET /api/rich-menu-groups/:id の data と同じ） */
export interface GroupDetail {
  id: string;
  accountId: string;
  name: string;
  chatBarText: string;
  size: MenuSize;
  isDefaultForAll: boolean;
  selected: boolean;
  status: 'draft' | 'published';
  pages: Array<{
    id: string;
    orderIndex: number;
    name: string;
    imageR2Key: string | null;
    areas: Array<{
      boundsX: number;
      boundsY: number;
      boundsWidth: number;
      boundsHeight: number;
      actionType: ActionType;
      actionData: Record<string, unknown>;
    }>;
  }>;
}

export interface EditorArea extends Rect {
  id: string;
  actionType: ActionType;
  actionData: Record<string, unknown>;
}

export interface EditorPage {
  id: string;
  /** サーバーに保存済みのページ。仮の id（tmp-）のページは false */
  saved: boolean;
  name: string;
  imageKey: string | null;
  areas: EditorArea[];
}

export interface Draft {
  name: string;
  chatBarText: string;
  selected: boolean;
  pages: EditorPage[];
}

export interface SavePayload {
  name: string;
  chatBarText: string;
  selected: boolean;
  pages: Array<{
    id?: string;
    name: string;
    orderIndex: number;
    areas: Array<{
      boundsX: number;
      boundsY: number;
      boundsWidth: number;
      boundsHeight: number;
      actionType: ActionType;
      actionData: Record<string, unknown>;
    }>;
  }>;
}

export function draftFromGroup(group: GroupDetail): Draft {
  return {
    name: group.name,
    chatBarText: group.chatBarText,
    selected: group.selected,
    pages: [...group.pages]
      .sort((a, b) => a.orderIndex - b.orderIndex)
      .map((page, p) => ({
        id: page.id,
        saved: true,
        name: page.name,
        imageKey: page.imageR2Key,
        areas: page.areas.map((area, i) => ({
          id: `a${p}-${i}`,
          x: area.boundsX,
          y: area.boundsY,
          width: area.boundsWidth,
          height: area.boundsHeight,
          actionType: area.actionType,
          actionData: area.actionData,
        })),
      })),
  };
}

/** 使っていない領域の id（a1, a2, ... の続き） */
export function nextAreaId(areas: readonly EditorArea[]): string {
  const used = new Set(areas.map((a) => a.id));
  for (let n = areas.length + 1; ; n++) if (!used.has(`n${n}`)) return `n${n}`;
}

/** 使っていない仮のページ id */
export function nextTempPageId(pages: readonly EditorPage[]): string {
  const used = new Set(pages.map((p) => p.id));
  for (let n = 1; ; n++) if (!used.has(`tmp-${n}`)) return `tmp-${n}`;
}

export function emptyActionData(type: ActionType): Record<string, unknown> {
  switch (type) {
    case 'uri':
      return { uri: '' };
    case 'message':
      return { text: '' };
    case 'postback':
      return { data: '', displayText: '' };
    case 'richmenuswitch':
      return { targetPageId: '' };
  }
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 種類ごとに必要な項目だけを残す */
export function cleanActionData(type: ActionType, data: Record<string, unknown>): Record<string, unknown> {
  switch (type) {
    case 'uri':
      return { uri: str(data.uri) };
    case 'message':
      return { text: str(data.text) };
    case 'postback': {
      const displayText = str(data.displayText);
      return { data: str(data.data), ...(displayText ? { displayText } : {}) };
    }
    case 'richmenuswitch':
      return { targetPageId: str(data.targetPageId) };
  }
}

export function draftToPayload(draft: Draft): SavePayload {
  return {
    name: draft.name.trim(),
    chatBarText: draft.chatBarText,
    selected: draft.selected,
    pages: draft.pages.map((page, orderIndex) => ({
      ...(page.saved ? { id: page.id } : {}),
      name: page.name.trim(),
      orderIndex,
      areas: page.areas.map((a) => ({
        boundsX: a.x,
        boundsY: a.y,
        boundsWidth: a.width,
        boundsHeight: a.height,
        actionType: a.actionType,
        actionData: cleanActionData(a.actionType, a.actionData),
      })),
    })),
  };
}

/** 変更の有無の比較に使う文字列（画像は即時に保存されるので含めない） */
export function draftSignature(draft: Draft): string {
  return JSON.stringify(draftToPayload(draft));
}

/** このページへ切り替える領域を持つページの名前（削除できるかの判定） */
export function pagesReferencing(draft: Draft, pageId: string): string[] {
  return draft.pages
    .filter((p) => p.id !== pageId && p.areas.some((a) => a.actionType === 'richmenuswitch' && a.actionData.targetPageId === pageId))
    .map((p) => p.name || '名前のないページ');
}

const URI_PATTERN = /^(https?:\/\/|line:\/\/|tel:)\S+$/i;

/**
 * 保存の入力を検査する。誤りは日本語の文の配列（空なら正しい）。
 * 保存済みのページの id は existingPageIds で渡す（切り替え先は保存済みのページだけ）。
 */
export function validatePayload(payload: SavePayload, size: MenuSize, existingPageIds: ReadonlySet<string>): string[] {
  const errors: string[] = [];
  const dims = IMAGE_DIMENSIONS[size];
  if (!payload.name.trim()) errors.push('メニュー名を入力してください。');
  else if (payload.name.length > NAME_MAX) errors.push(`メニュー名は ${NAME_MAX} 字以内にしてください。`);
  if (!payload.chatBarText) errors.push('トーク画面下の文言を入力してください。');
  else if (payload.chatBarText.length > CHAT_BAR_MAX) errors.push(`トーク画面下の文言は ${CHAT_BAR_MAX} 字以内にしてください。`);
  if (payload.pages.length === 0) errors.push('ページが 1 つ以上必要です。');
  payload.pages.forEach((page, p) => {
    const label = `ページ ${p + 1}`;
    if (!page.name.trim()) errors.push(`${label} の名前を入力してください。`);
    else if (page.name.length > NAME_MAX) errors.push(`${label} の名前は ${NAME_MAX} 字以内にしてください。`);
    if (page.areas.length > MAX_AREAS) errors.push(`${label} の領域は ${MAX_AREAS} 個までです。`);
    page.areas.forEach((area, i) => {
      const where = `${label} の領域 ${i + 1}`;
      const { boundsX: x, boundsY: y, boundsWidth: w, boundsHeight: h } = area;
      if (![x, y, w, h].every(Number.isInteger)) errors.push(`${where} の位置と大きさは整数にしてください。`);
      else if (w < MIN_AREA || h < MIN_AREA) errors.push(`${where} の幅と高さは ${MIN_AREA} 以上にしてください。`);
      else if (x < 0 || y < 0 || x + w > dims.width || y + h > dims.height) {
        errors.push(`${where} が画像（${dims.width}×${dims.height}）からはみ出しています。`);
      }
      if (area.actionType === 'richmenuswitch') {
        const target = area.actionData.targetPageId;
        if (typeof target === 'string' && target !== '' && !existingPageIds.has(target)) {
          errors.push(`${where} の切り替え先は、保存済みのページから選んでください。`);
        }
      }
    });
  });
  return errors;
}

/** LINE に登録できる状態かを検査する（保存の検査に加えて、画像と動作の中身） */
export function validateForPublish(draft: Draft): string[] {
  const errors: string[] = [];
  const ids = new Set(draft.pages.filter((p) => p.saved).map((p) => p.id));
  draft.pages.forEach((page, p) => {
    const label = `ページ ${p + 1}`;
    if (!page.imageKey) errors.push(`${label} に画像がありません。画像を選んでください。`);
    if (page.areas.length === 0) errors.push(`${label} に領域がありません。LINE は領域を 1 つ以上必要とします。`);
    page.areas.forEach((area, i) => {
      const where = `${label} の領域 ${i + 1}`;
      const d = cleanActionData(area.actionType, area.actionData);
      if (area.actionType === 'uri') {
        const uri = d.uri as string;
        if (!uri) errors.push(`${where} の URL を入力してください。`);
        else if (!URI_PATTERN.test(uri) || uri.length > URI_MAX) errors.push(`${where} の URL は https:// などで始まる ${URI_MAX} 字以内の形にしてください。`);
      } else if (area.actionType === 'message') {
        const text = d.text as string;
        if (!text.trim()) errors.push(`${where} の送るテキストを入力してください。`);
        else if (text.length > TEXT_MAX) errors.push(`${where} の送るテキストは ${TEXT_MAX} 字以内にしてください。`);
      } else if (area.actionType === 'postback') {
        const data = d.data as string;
        if (!data) errors.push(`${where} のポストバックの data を入力してください。`);
        else if (data.length > TEXT_MAX) errors.push(`${where} のポストバックの data は ${TEXT_MAX} 字以内にしてください。`);
        if (typeof d.displayText === 'string' && d.displayText.length > TEXT_MAX) errors.push(`${where} の表示文字は ${TEXT_MAX} 字以内にしてください。`);
      } else {
        const target = d.targetPageId as string;
        if (!target || !ids.has(target)) errors.push(`${where} の切り替え先のページを選んでください。`);
      }
    });
  });
  return errors;
}

/** 領域の動作を 1 行で言う（プレビューの表示に使う） */
export function describeAction(area: Pick<EditorArea, 'actionType' | 'actionData'>, pages: readonly Pick<EditorPage, 'id' | 'name'>[]): string {
  const d = cleanActionData(area.actionType, area.actionData);
  switch (area.actionType) {
    case 'uri':
      return d.uri ? `URL を開きます：${d.uri as string}` : 'URL がまだ設定されていません。';
    case 'message':
      return d.text ? `次のテキストを送ります：${d.text as string}` : '送るテキストがまだ設定されていません。';
    case 'postback':
      return d.data ? `ポストバックを送ります：${d.data as string}${d.displayText ? `（表示文字 ${d.displayText as string}）` : ''}` : 'ポストバックがまだ設定されていません。';
    case 'richmenuswitch': {
      const target = pages.find((p) => p.id === d.targetPageId);
      return target ? `「${target.name}」のページへ切り替えます。` : '切り替え先がまだ設定されていません。';
    }
  }
}
