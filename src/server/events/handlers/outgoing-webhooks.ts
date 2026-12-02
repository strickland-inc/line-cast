import { fireOutgoingWebhooks } from '../../webhooks';
import type { EventHandler } from '../bus';

const handler: EventHandler = {
  stage: 1,
  name: 'outgoing-webhooks',
  async handle(event) {
    await fireOutgoingWebhooks(event.type, {
      ...(event.friendId ? { friendId: event.friendId } : {}),
      eventData: event.eventData,
    });
  },
};

export default handler;
