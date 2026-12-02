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
