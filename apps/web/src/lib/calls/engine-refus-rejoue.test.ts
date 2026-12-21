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

const PERTE = Symbol('perte');

const suite = (...reponses: readonly unknown[]) => {
  let servis = 0;
  return {
    then: (resolve: (value: unknown) => void, reject: (reason: unknown) => void) => {
      const reponse = reponses[Math.min(servis, reponses.length - 1)];
      servis += 1;
      if (reponse === PERTE) reject(new Error('socket tombée'));
      else resolve(reponse);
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

  test('appel terminé entre-temps : le refus d’accusé solde la dette sans rejeu ni erreur visible', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_END]: suite(PERTE, { success: false }) } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    h.engine.decline();
    await flush();
    h.binding.authenticated();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { code: 'NOT_A_PARTICIPANT', message: 'x', callId: 'call-9' });
    await flush();
    h.binding.authenticated();
    await flush();
    expect(ends(h.requested)).toHaveLength(2);
    expect(h.call()).toBeNull();
    expect(h.notices.getState().notice).toBeNull();
  });

  test('la relecture de check-active ne refait pas sonner l’appel refusé', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_END]: perdu(1) } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    h.engine.decline();
    await flush();
    h.binding.authenticated();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    expect(h.call()).toBeNull();
    expect(h.tones.filter((tone) => tone === 'start:ring')).toHaveLength(1);
  });

  test('une invitation explicite fait de nouveau sonner l’appel refusé', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_END]: { success: true } } });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, initiated);
    h.engine.decline();
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...initiated, invitedBy: { userId: 'u-awa', username: 'awa', displayName: 'Awa', avatar: null } });
    expect(h.call()?.phase.kind).toBe('incoming');
    expect(h.call()?.callId).toBe('call-9');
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

  test('la relecture de check-active ne remet pas en attente l’appel refusé', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_END]: perdu(1) } });
    await h.engine.start(DIRECT);
    const second = { ...initiated, callId: 'call-2', conversationId: 'c-2' };
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, second);
    h.engine.declineWaiting();
    await flush();
    h.binding.authenticated();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, second);
    await flush();
    expect(h.store.getState().waiting).toBeNull();
  });

  test('la mémoire des refus est bornée aux huit derniers', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_END]: { success: true } } });
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...initiated, callId: `call-r${n}` });
      h.engine.decline();
    }
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...initiated, callId: 'call-r2' });
    expect(h.call()).toBeNull();
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, { ...initiated, callId: 'call-r1' });
    expect(h.call()?.callId).toBe('call-r1');
  });
});
