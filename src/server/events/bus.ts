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
  lineAccountId: string | null;
  eventData: Record<string, unknown>;
};

export type EventHandler = {
  stage: 1 | 2;
  name: string;
  handle(event: FiredEvent): Promise<void>;
};

const modules = import.meta.glob<{ default: EventHandler }>('./handlers/*.ts');

let loaded: Promise<EventHandler[]> | null = null;

export function loadEventHandlers(): Promise<EventHandler[]> {
  loaded ??= Promise.all(Object.values(modules).map((load) => load()))
    .then((mods) =>
      mods
        .map((m) => m.default)
        .filter((h): h is EventHandler => !!h && (h.stage === 1 || h.stage === 2))
        .sort((a, b) => a.name.localeCompare(b.name)),
    )
    .catch((error: unknown) => {
      loaded = null;
      throw error;
    });
  return loaded;
}

const inFlightTagChanges = new Set<string>();

let readScore: (friendId: string) => Promise<number | null> = async () => null;
export function setScoreReader(fn: (friendId: string) => Promise<number | null>): void {
  readScore = fn;
}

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
