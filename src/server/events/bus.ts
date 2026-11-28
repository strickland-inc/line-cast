// イベントバス。
//
// 第1段（並列）: 送信 Webhook、スコアリング、広告コンバージョン
// 第2段: 第1段のあとのスコアを eventData.currentScore に入れて、オートメーション
//
// 各領域は src/server/events/handlers/<領域>.ts に EventHandler を default export する。
// このファイルを各領域から直さない（ハンドラはファイルを置くだけで読み込まれる）。
// ハンドラは最初の fireEvent で読み込む。ハンドラの先（friends、tags など）はこのファイルを import するので、
// 先に読むと循環で初期化前の値に触れる。遅らせれば、ハンドラは他のモジュールを静的に import してよい。

export type EventType =
  | 'friend_add'
  | 'friend_unfollow'
  | 'message_received'
  | 'postback'
  | 'postback_received'
  | 'tag_change'
  | 'form_submitted'
  | 'cv_fire'
  | 'score_threshold'
  | (string & {});

export type FiredEvent = {
  type: EventType;
  friendId: string | null;
  /** 受信したアカウント。tag_change では送信元を決め直した値 */
  lineAccountId: string | null;
  /** イベントの中身。項目名は line-harness-oss と同じ（外部の Webhook 受け手が読む。replyToken、text、tagId、action など） */
  eventData: Record<string, unknown>;
};

export type EventHandler = {
  /** 1 は並列の第1段、2 は第1段のあとの第2段 */
  stage: 1 | 2;
  name: string;
  handle(event: FiredEvent): Promise<void>;
};

const modules = import.meta.glob<{ default: EventHandler }>('./handlers/*.ts');

let loaded: Promise<EventHandler[]> | null = null;

/** handlers/ の全ファイルを読み、名前の順に並べる。最初の呼び出しで1回だけ読む */
export function loadEventHandlers(): Promise<EventHandler[]> {
  loaded ??= Promise.all(Object.values(modules).map((load) => load()))
    .then((mods) =>
      mods
        .map((m) => m.default)
        .filter((h): h is EventHandler => !!h && (h.stage === 1 || h.stage === 2))
        .sort((a, b) => a.name.localeCompare(b.name)),
    )
    .catch((error: unknown) => {
      // 読み込みに失敗したら次の発火で読み直す
      loaded = null;
      throw error;
    });
  return loaded;
}

/** 同じ dispatch の中での tag_change の再発火を止めるためのキー */
const inFlightTagChanges = new Set<string>();

/** 第1段のあとに現在のスコアを読む関数。友だちの領域が setScoreReader で差し込む */
let readScore: (friendId: string) => Promise<number | null> = async () => null;
export function setScoreReader(fn: (friendId: string) => Promise<number | null>): void {
  readScore = fn;
}

/**
 * イベントを発火する。ハンドラの失敗は記録して握りつぶし、呼び出し元を止めない。
 */
export async function fireEvent(event: FiredEvent): Promise<void> {
  let key: string | null = null;
  if (event.type === 'tag_change' && event.friendId) {
    key = `${event.friendId}:${String(event.eventData.tagId ?? '')}:${String(event.eventData.action ?? '')}`;
    if (inFlightTagChanges.has(key)) return;
    inFlightTagChanges.add(key);
  }
  try {
    let all: EventHandler[];
    try {
      all = await loadEventHandlers();
    } catch (error) {
      console.error('[event-bus] failed to load handlers', error);
      return;
    }
    await Promise.all(all.filter((h) => h.stage === 1).map((h) => runSafely(h, event)));
    const currentScore = event.friendId ? await readScore(event.friendId) : null;
    const stage2Event: FiredEvent = {
      ...event,
      eventData: { ...event.eventData, ...(currentScore === null ? {} : { currentScore }) },
    };
    for (const h of all.filter((h) => h.stage === 2)) await runSafely(h, stage2Event);
  } finally {
    if (key) inFlightTagChanges.delete(key);
  }
}

async function runSafely(h: EventHandler, event: FiredEvent): Promise<void> {
  try {
    await h.handle(event);
  } catch (error) {
    console.error(`[event-bus] ${h.name} failed for ${event.type}`, error);
  }
}
