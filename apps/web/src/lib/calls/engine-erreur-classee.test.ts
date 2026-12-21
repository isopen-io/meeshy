import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { CLIENT_EVENTS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, flush, harness, PEER } from '@/test-support/call-engine-harness';

import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';

import { controlNoticeText } from './call-control-text';
import { resetCallTransportForTests } from './call-transport';

/**
 * **UNE ERREUR D'APPEL SE CLASSE, ELLE NE TERMINE PAS TOUT** (#18657) — iso iOS
 * (`CallErrorDisposition`, `CallResumePolicy.isTransientDuringResume`).
 */
beforeAll(async () => {
  await loadCallControlsCatalog('fr');
});
afterEach(() => resetCallTransportForTests());

const outgoing = async (options: Parameters<typeof harness>[0] = {}) => {
  const h = harness(options);
  await h.engine.start(DIRECT);
  return h;
};

const connected = async (options: Parameters<typeof harness>[0] = {}) => {
  const h = await outgoing(options);
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
  h.linkState(h.links[0] as never, 'connected');
  return h;
};

describe('call:error pendant un appel', () => {
  test('RATE_LIMIT_EXCEEDED en mise en relation : avis, l’appel tient', async () => {
    const h = await outgoing();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: 'call-1', code: 'RATE_LIMIT_EXCEEDED', message: 'x' });
    expect(h.call()?.phase.kind).toBe('outgoing');
    expect(h.notices.getState().notice).toEqual({ kind: 'call-error', code: 'RATE_LIMIT_EXCEEDED' });
    expect(controlNoticeText('fr', { kind: 'call-error', code: 'RATE_LIMIT_EXCEEDED' }, () => null)).toBe('Trop de tentatives : réessayez dans un instant');
  });

  test('une erreur sans callId pendant un appel se dit, sans le terminer', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { code: 'MEDIA_FAILED', message: 'x' });
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.notices.getState().notice).toEqual({ kind: 'call-error', code: 'MEDIA_FAILED' });
    expect(controlNoticeText('fr', { kind: 'call-error', code: 'MEDIA_FAILED' }, () => null)).toBe('Un incident est survenu pendant l’appel');
  });

  test('RATE_LIMIT_EXCEEDED sans callId pendant un appel établi : avis, l’appel tient', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { code: 'RATE_LIMIT_EXCEEDED', message: 'x', details: { retryAfter: 3 } });
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.notices.getState().notice).toEqual({ kind: 'call-error', code: 'RATE_LIMIT_EXCEEDED' });
  });

  test('une erreur fatale attribuée à un appel établi se dit, sans raccrocher', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: 'call-1', code: 'NOT_A_PARTICIPANT', message: 'x' });
    expect(h.call()?.phase.kind).toBe('connected');
    expect(h.notices.getState().notice).toEqual({ kind: 'call-error', code: 'NOT_A_PARTICIPANT' });
  });

  test('une erreur d’un autre appel est ignorée', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: 'autre', code: 'MEDIA_FAILED', message: 'x' });
    expect(h.notices.getState().notice).toBeNull();
    expect(h.call()?.phase.kind).toBe('connected');
  });

  test('une erreur fatale en mise en relation termine l’appel', async () => {
    const h = await outgoing();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: 'call-1', code: 'MEDIA_FAILED', message: 'x' });
    expect(h.call()?.phase).toMatchObject({ kind: 'ended', reason: 'failed', detail: 'MEDIA_FAILED' });
  });

  test('CALL_ENDED attribué est terminal', async () => {
    const h = await connected();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: 'call-1', code: 'CALL_ENDED', message: 'x' });
    expect(h.call()?.phase.kind).toBe('ended');
  });
});

/**
 * **UN REFUS DÉJÀ JUGÉ PAR SON ACCUSÉ NE SE REDIT PAS** — la passerelle acquitte le refus
 * d'un `call:join` PUIS l'émet en `call:error` (`CallEventsHandler`, `call:join`). La
 * rejointe de reconnexion et la jointure de sonnerie laissent l'appel vivant sur ce refus,
 * par décision (`EffetDuRefus`) : son écho ne contredit pas cette décision. C'est le
 * `isTransientDuringResume` d'iOS, jugé ici par l'accusé lui-même.
 */
describe('l’écho d’un refus de jointure', () => {
  const refused = (code: string) => ({ acks: { [CLIENT_EVENTS.CALL_JOIN]: { success: false, error: { code, message: 'x' } } } });

  test('la rejointe de reconnexion refusée : son écho ne se dit pas, l’appel tient', async () => {
    const h = await connected(refused('NOT_A_PARTICIPANT'));
    h.binding.authenticated();
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: 'call-1', code: 'NOT_A_PARTICIPANT', message: 'x' });
    expect(h.notices.getState().notice).toBeNull();
    expect(h.call()?.phase.kind).toBe('connected');
  });

  test('l’écho ne vaut qu’une fois : la même erreur, rejouée ensuite, se dit', async () => {
    const h = await connected(refused('CALL_STATE_CONFLICT'));
    h.binding.authenticated();
    await flush();
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: 'call-1', code: 'CALL_STATE_CONFLICT', message: 'x' });
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: 'call-1', code: 'CALL_STATE_CONFLICT', message: 'x' });
    expect(h.notices.getState().notice).toEqual({ kind: 'call-error', code: 'CALL_STATE_CONFLICT' });
  });

  test('CALL_ENDED pendant la sonnerie : l’appel entrant s’efface, sans écran de fin', async () => {
    const h = harness({ ringWarmup: true, ...refused('CALL_ENDED') });
    h.engine.handle(SERVER_EVENTS.CALL_INITIATED, {
      callId: 'call-9',
      conversationId: 'c-1',
      mode: 'p2p',
      type: 'audio',
      initiator: { userId: PEER, username: 'amina', displayName: 'Amina', avatar: null },
      participants: [],
      iceServers: [{ urls: 'turn:turn.example' }],
    });
    await flush();
    expect(h.call()?.phase.kind).toBe('incoming');
    h.engine.handle(SERVER_EVENTS.CALL_ERROR, { callId: 'call-9', code: 'CALL_ENDED', message: 'x' });
    expect(h.call()).toBeNull();
    expect(h.notices.getState().notice).toBeNull();
  });
});

