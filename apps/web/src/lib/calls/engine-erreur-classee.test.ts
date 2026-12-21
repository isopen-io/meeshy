import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { classerErreurAppel } from '@meeshy/shared/types/call-join-refusal';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { DIRECT, harness, PEER } from '@/test-support/call-engine-harness';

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

const outgoing = async () => {
  const h = harness();
  await h.engine.start(DIRECT);
  return h;
};

const connected = async () => {
  const h = await outgoing();
  h.engine.handle(SERVER_EVENTS.CALL_PARTICIPANT_JOINED, { callId: 'call-1', participant: { id: 'p-2', userId: PEER, username: 'amina', displayName: 'Amina' } });
  h.linkState(h.links[0] as never, 'connected');
  return h;
};

describe('la loi des erreurs d’appel', () => {
  test('les classes', () => {
    expect(classerErreurAppel('RATE_LIMIT_EXCEEDED', false)).toBe('avis');
    expect(classerErreurAppel('CALL_ENDED', true)).toBe('fin');
    expect(classerErreurAppel('NOT_A_PARTICIPANT', true)).toBe('ignorer');
    expect(classerErreurAppel('CALL_STATE_CONFLICT', true)).toBe('ignorer');
    expect(classerErreurAppel('NOT_A_PARTICIPANT', false)).toBe('fatale');
    expect(classerErreurAppel('MEDIA_FAILED', false)).toBe('fatale');
  });
});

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
