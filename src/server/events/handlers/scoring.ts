// イベントバスの第1段: スコアリング。種類の合う有効な scoring_rules をすべて足す。
// friends/score は読み込むと bus.ts の setScoreReader を呼ぶので、第2段に渡す今のスコアもここで決まる。
import { applyScoring } from '../../friends/score';
import type { EventHandler } from '../bus';

const handler: EventHandler = {
  stage: 1,
  name: 'scoring',
  async handle(event) {
    if (!event.friendId) return;
    await applyScoring(event.friendId, event.type);
  },
};

export default handler;
