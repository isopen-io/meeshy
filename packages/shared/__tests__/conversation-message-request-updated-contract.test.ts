import { describe, expect, it } from 'vitest';

import { SERVER_EVENTS } from '../types/socketio-events.js';

/**
 * #14452 — accepter une demande de message prévient les autres appareils de
 * l'acceptant. Le canal vit au contrat, au même titre que les autres
 * `conversation:*` : un nom déclaré, épelé `entity:action-word`, unique.
 * La charge (`{ conversationId, messageRequest: null }`) est verrouillée
 * côté émission par le témoin de la route d'acceptation.
 */
describe('conversation:message-request-updated (#14452)', () => {
  it('est déclaré au contrat sous CONVERSATION_MESSAGE_REQUEST_UPDATED', () => {
    expect((SERVER_EVENTS as Readonly<Record<string, unknown>>).CONVERSATION_MESSAGE_REQUEST_UPDATED).toBe(
      'conversation:message-request-updated',
    );
  });

  it('ne partage son nom avec aucun autre canal déclaré', () => {
    expect(Object.values(SERVER_EVENTS).filter((name) => name === 'conversation:message-request-updated')).toHaveLength(1);
  });
});
