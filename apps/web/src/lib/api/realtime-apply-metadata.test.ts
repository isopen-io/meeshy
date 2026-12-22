import { describe, expect, test } from 'bun:test';

import type { SocketIOMessage } from '@meeshy/shared/types/socketio-events/message';

import { unreadCallOf } from '@/lib/view/unread-below';

import { rawMessageFromSocket } from './realtime-apply';

/**
 * #25569 — LE RÉSUMÉ D'APPEL ARRIVÉ EN DIRECT GARDE SA `metadata`. La passerelle le diffuse par
 * le transport REST/ZMQ (`CallEventsHandler.postCallSummary` → `_broadcastNewMessage`), qui sert
 * `metadata` brut (`SocketIOMessage.metadata`). Le décodeur l'énumérait sans elle : la pastille
 * de retour en bas (#21803) ne pouvait montrer un appel manqué qu'après un rechargement du fil.
 * Le gate `check-thread-unread-pill.mjs` l'a trouvé.
 */
const socketMessage = (partial: Partial<SocketIOMessage>): SocketIOMessage => ({
  id: 'm-call-1',
  conversationId: 'c-a',
  senderId: 'u-other',
  content: 'Appel manqué',
  originalLanguage: 'fr',
  messageType: 'system',
  createdAt: '2026-12-21T09:05:00.000Z' as unknown as Date,
  ...partial,
});

const MISSED = { kind: 'call', callId: 'call-1', initiatorId: 'u-other', callType: 'video', outcome: 'missed', durationSeconds: 0 } as const;

describe('rawMessageFromSocket — la metadata servie survit au décodage (#25569)', () => {
  test('un appel manqué arrivé en direct se lit comme celui que le fil recharge', () => {
    expect(unreadCallOf(rawMessageFromSocket(socketMessage({ metadata: MISSED })))).toEqual({ media: 'video', tone: 'error' });
  });

  test('une charge sans metadata (le transport socket) n’en fabrique aucune', () => {
    expect('metadata' in rawMessageFromSocket(socketMessage({}))).toBe(false);
    expect('metadata' in rawMessageFromSocket(socketMessage({ metadata: null }))).toBe(false);
  });
});
