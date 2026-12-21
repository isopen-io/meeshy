import { afterEach, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, PEER, flush, harness } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';

/**
 * **UN REFUS SOCKET COUPÉE EST REJOUÉ À LA RECONNEXION** (#24468). `call:end` `rejected`
 * passe par la dette du raccroché : la raison est conservée au rejeu, et l'appelant cesse
 * de sonner dès le retour du réseau. Un accusé quelconque (même un refus) solde la dette.
 */

afterEach(() => resetCallTransportForTests());

const initiated = { callId: 'call-9', conversationId: 'c-1', mode: 'p2p', type: 'video', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] };

const perdu = (pertes: number) => {
  let servis = 0;
  return {
    then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
      servis += 1;
      if (servis <= pertes) reject(new Error('socket tombée'));
      else resolve({ success: true });
    },
  };
};

const ends = (requested: ReadonlyArray<readonly [string, unknown]>) => requested.filter(([event]) => event === CLIENT_EVENTS.CALL_END);

describe('refus rejoué (#24468)', () => {
  test('refus hors ligne : dette ; reconnexion : un seul call:end rejected', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_END]: perdu(1) } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    h.engine.decline();
    await flush();
    expect(h.call()).toBeNull();
    expect(ends(h.requested)).toEqual([[CLIENT_EVENTS.CALL_END, { callId: 'call-9', reason: 'rejected' }]]);

    h.binding.authenticated();
    await flush();
    h.binding.authenticated();
    await flush();

    expect(ends(h.requested)).toEqual([
      [CLIENT_EVENTS.CALL_END, { callId: 'call-9', reason: 'rejected' }],
      [CLIENT_EVENTS.CALL_END, { callId: 'call-9', reason: 'rejected' }],
    ]);
  });

  test('appel terminé entre-temps : la réponse d’erreur solde la dette sans rejeu ni erreur visible', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_END]: { success: false, error: { code: 'NOT_A_PARTICIPANT', message: 'x' } } } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    h.engine.decline();
    await flush();
    h.binding.authenticated();
    await flush();
    expect(ends(h.requested)).toHaveLength(1);
    expect(h.call()).toBeNull();
  });

  test('refus de l’appel en attente : même dette, raison conservée', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_END]: perdu(1) } });
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...initiated, callId: 'call-2', conversationId: 'c-2' });
    h.engine.declineWaiting();
    await flush();
    h.binding.authenticated();
    await flush();
    expect(ends(h.requested).filter(([, p]) => (p as { callId: string }).callId === 'call-2')).toEqual([
      [CLIENT_EVENTS.CALL_END, { callId: 'call-2', reason: 'rejected' }],
      [CLIENT_EVENTS.CALL_END, { callId: 'call-2', reason: 'rejected' }],
    ]);
  });
});
