import { afterEach, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { PEER, flush, harness } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * **RACCROCHER UNE SONNERIE, C'EST LA REFUSER** (#25559) — le secours de l'écran d'appel n'a qu'un geste,
 * `hangup` : sur un appel entrant, il part au serveur comme le Refuser de l'écran, `call:end` `rejected`.
 */

afterEach(() => resetCallTransportForTests());

const initiated = { callId: 'call-ring', conversationId: 'c-1', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };

const endsOf = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END);

test('raccrocher un appel qui sonne le refuse, exactement comme « Refuser »', async () => {
  const declined = harness();
  declined.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
  declined.engine.decline();
  await flush();

  const hungUp = harness();
  hungUp.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
  expect(hungUp.call()?.phase.kind).toBe('incoming');
  hungUp.engine.hangup();
  await flush();

  expect(hungUp.call()).toBeNull();
  expect(endsOf(hungUp.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-ring', reason: 'rejected' }]]);
  expect(endsOf(hungUp.requested)).toEqual(endsOf(declined.requested));
});
