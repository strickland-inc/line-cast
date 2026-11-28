// シナリオの表示名と、ステップの配信タイミングの書き方。
import { formatMinutes } from '../format';

export const DELIVERY_MODE_LABEL: Record<string, string> = {
  relative: '前のステップからの間隔',
  elapsed: '登録からの経過時間',
  absolute_time: '時刻指定',
};

export const DELIVERY_MODE_HINT: Record<string, string> = {
  relative: '前のステップを送ってから、決めた分数のあとに送ります（従来の方式）。',
  elapsed: '登録してから「◯日◯時間◯分後」に送ります。例：追加の1時間後。',
  absolute_time: '登録日から「◯日後の◯時◯分」に送ります。例：毎日 9:00。',
};

export const TRIGGER_LABEL: Record<string, string> = {
  friend_add: '友だち追加時',
  tag_added: 'タグ付与時',
  manual: '手動',
};

export interface StepTiming {
  delayMinutes: number;
  offsetDays: number | null;
  offsetMinutes: number | null;
  deliveryTime: string | null;
}

/** 「前のステップから1日2時間後」「登録から3日後の 09:00」「即時」 */
export function describeTiming(mode: string, step: StepTiming): string {
  if (mode === 'elapsed') {
    const total = (step.offsetDays ?? 0) * 1440 + (step.offsetMinutes ?? 0);
    return total === 0 ? '登録してすぐ' : `登録から${formatMinutes(total)}後`;
  }
  if (mode === 'absolute_time') {
    const days = step.offsetDays ?? 0;
    return `登録から${days === 0 ? '当日' : `${days}日後`}の ${step.deliveryTime ?? '--:--'}`;
  }
  return step.delayMinutes === 0 ? '即時（前のステップのすぐあと）' : `前のステップから${formatMinutes(step.delayMinutes)}後`;
}

export const CONDITION_LABEL: Record<string, string> = {
  tag_exists: 'タグがある',
  tag_not_exists: 'タグがない',
  metadata_equals: '属性が一致する',
  metadata_not_equals: '属性が一致しない',
};
