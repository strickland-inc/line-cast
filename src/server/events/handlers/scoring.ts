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
