// イベントバスの第2段: オートメーション。eventData.currentScore は第1段のあとのスコア。
import { processAutomations } from '../../automations/run';
import type { EventHandler } from '../bus';

const handler: EventHandler = {
  stage: 2,
  name: 'automations',
  async handle(event) {
    await processAutomations(event);
  },
};

export default handler;
