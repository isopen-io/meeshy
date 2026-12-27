import { afterEach, describe, expect, test } from 'bun:test';
import { CALL_WAITING_HANDOFF_MS } from '@meeshy/shared/types/call-rules';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER } from '@/test-support/call-engine-harness';

import { resetCallTransportForTests } from './call-transport';
import { joinPayload } from './join-flights';

/**
 * LA REPRISE VOLONTAIRE SE DÉCLARE (#26715) : la passerelle ne reprend l'appel
 * à un autre appareil du compte que sur une preuve. `takeOver` marque les
 * jointures nées d'un GESTE sur un appel en cours ; ni la sonnerie, ni le
 * décroché, ni la rejointe de reconnexion ne la posent.
 */

afterEach(() => resetCallTransportForTests());

type Harness = ReturnType<typeof harness>;

const joins = (h: Harness) => h.requested.filter(([event]) => event === CLIENT_EVENTS.CALL_JOIN).map(([, payload]) => payload as Record<string, unknown>);

const marks = (h: Harness) => joins(h).map((payload) => payload.takeOver);

const INCOMING = (callId: string) => ({ callId, conversationId: callId === 'call-1' ? 'c-1' : 'c-2', mode: 'p2p', type: 'audio', initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null }, participants: [] });

describe('un geste sur un appel en cours marque sa jointure', () => {
  test('« Joindre » (liste, fil, fiche, notice)', async () => {
    const h = harness();
    await h.engine.join({ ...DIRECT, callId: 'call-7' });
    expect(marks(h)).toEqual([true]);
  });

  test('« Reprendre l’appel » (bandeau)', async () => {
    const h = harness();
    await h.engine.join({ ...DIRECT, callId: 'call-7', resuming: true });
    expect(marks(h)).toEqual([true]);
  });

  test('« Appeler » une conversation dont l’appel est en cours', async () => {
    const h = harness({ activeCallId: 'call-7' });
    await h.engine.start(DIRECT);
    expect(marks(h)).toEqual([true]);
  });

  test('« Appeler » refusé CALL_ALREADY_ACTIVE rejoint l’appel désigné', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_INITIATE]: { success: false, error: { code: 'CALL_ALREADY_ACTIVE', activeCallId: 'call-raced' } } } });
    await h.engine.start(DIRECT);
    expect(marks(h)).toEqual([true]);
  });
});

describe('une jointure sans geste de reprise ne porte pas la marque', () => {
  test('la sonnerie puis le décroché', async () => {
    const h = harness({ ringWarmup: true, mediaGranted: async () => false });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INCOMING('call-1'));
    await flush();
    await h.engine.accept();
    expect(joins(h).map((payload) => payload.onRing)).toEqual([true, undefined]);
    expect(joins(h).some((payload) => 'takeOver' in payload)).toBe(false);
  });

  test('la rejointe de reconnexion, même après une reprise par geste', async () => {
    const h = harness();
    await h.engine.join({ ...DIRECT, callId: 'call-7' });
    h.binding.authenticated();
    await flush();
    expect(marks(h)).toEqual([true, undefined]);
    expect('takeOver' in (joins(h)[1] ?? {})).toBe(false);
  });

  test('« Raccrocher et répondre » au second appel', async () => {
    const h = harness();
    await h.engine.start(DIRECT);
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, INCOMING('call-2'));
    const answered = h.engine.answerWaiting();
    await flush();
    h.advance(CALL_WAITING_HANDOFF_MS);
    await answered;
    await flush();
    expect(joins(h).map((payload) => payload.callId)).toEqual(['call-2']);
    expect('takeOver' in (joins(h)[0] ?? {})).toBe(false);
  });
});

describe('la charge de call:join porte AU PLUS une marque', () => {
  const settings = { audioEnabled: true, videoEnabled: false };

  test('sans marque, ni onRing ni takeOver, jamais à false', () => {
    expect(joinPayload('call-1', settings)).toEqual({ callId: 'call-1', settings });
  });

  test('la reprise ne dit pas la sonnerie, la sonnerie ne dit pas la reprise', () => {
    expect(joinPayload('call-1', settings, 'takeOver')).toEqual({ callId: 'call-1', takeOver: true, settings });
    expect(joinPayload('call-1', settings, 'onRing')).toEqual({ callId: 'call-1', onRing: true, settings });
  });
});

describe('une reconnexion qui SUPPLANTE une reprise non acquittée la déclare encore', () => {
  const tenuPuisServi = () => {
    let servis = 0;
    return {
      then: (resolve: (value: unknown) => void) => {
        servis += 1;
        if (servis > 1) resolve({ success: true, data: { callSession: { participants: [] }, iceServers: [] } });
      },
    };
  };

  test('« Joindre », la socket tombe avant l’accusé : la rejointe porte takeOver, sinon le geste est perdu', async () => {
    const h = harness({ acks: { [CLIENT_EVENTS.CALL_JOIN]: tenuPuisServi() } });
    void h.engine.join({ ...DIRECT, callId: 'call-7' });
    await flush();
    expect(marks(h)).toEqual([true]);
    h.binding.authenticated();
    await flush();
    expect(marks(h)).toEqual([true, true]);
  });

  test('une fois la reprise acquittée, la rejointe suivante ne la répète pas', async () => {
    const h = harness();
    await h.engine.join({ ...DIRECT, callId: 'call-7' });
    h.binding.authenticated();
    await flush();
    h.binding.authenticated();
    await flush();
    expect(marks(h)).toEqual([true, undefined, undefined]);
  });
});
