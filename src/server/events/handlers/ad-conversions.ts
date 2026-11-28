// イベントバスの第1段: 広告 CV の送信。イベントが CV 名（eventData.conversionEventName）を持ち、友だちが分かるときだけ送る。
import { sendAdConversions } from '../../adplatforms';
import type { EventHandler } from '../bus';

const handler: EventHandler = {
  stage: 1,
  name: 'ad-conversions',
  async handle(event) {
    const name = event.eventData.conversionEventName;
    if (!event.friendId || typeof name !== 'string' || !name) return;
    const value = event.eventData.conversionValue;
    await sendAdConversions(event.friendId, name, typeof value === 'number' ? value : undefined);
  },
};

export default handler;
