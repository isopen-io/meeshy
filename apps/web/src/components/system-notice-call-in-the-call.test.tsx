import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { conversationActiveCallQueryKey } from '@/lib/api/call-sessions';
import { FIXTURE_ACTIVE_CALL_KEY, FIXTURE_LIVE_CALL_ID } from '@/lib/api/fixtures-calls';
import { appQueryClient } from '@/lib/api/query-client';
import { callNoticeOffer, type CallNoticeTarget } from '@/lib/calls/call-notice';
import { callStore, type ActiveCall, type CallPhase } from '@/lib/calls/call-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { SystemRow } from '@/lib/view/message-badges';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SystemNotice } from './system-notice';

/**
 * #24243 — la bulle d'un appel en cours lit la présence de l'onglet : dans l'appel, elle dit
 * « Vous êtes dans l'appel » (et son toucher ramène l'écran d'appel) ; elle ne propose « Rejoindre » qu'à
 * qui n'y est pas ; l'onglet qui sonne ou qui vient de finir n'y reçoit rien.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();
const CONVERSATION = 'c-kwame';
const liveRow: SystemRow = { kind: 'call', callType: 'video', text: 'Appel vidéo en cours' };
const target: CallNoticeTarget = { conversationId: CONVERSATION, callId: FIXTURE_LIVE_CALL_ID, media: 'video', live: true, transcript: false, recording: null };

const callIn = (phase: CallPhase, overrides: Partial<ActiveCall> = {}): ActiveCall =>
  ({ callId: FIXTURE_LIVE_CALL_ID, conversationId: CONVERSATION, media: 'video', phase, display: 'pill', members: {}, remoteStreams: {}, captions: [], connectedAt: null, ...overrides }) as ActiveCall;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  mounter.unmountAll();
  callStore.setState({ call: null });
  appQueryClient.removeQueries({ queryKey: conversationActiveCallQueryKey(CONVERSATION) });
  localStorage.removeItem(FIXTURE_ACTIVE_CALL_KEY);
});

const mount = async () => {
  localStorage.setItem(FIXTURE_ACTIVE_CALL_KEY, FIXTURE_LIVE_CALL_ID);
  const host = await mounter.mount(<SystemNotice row={liveRow} timeString="12:40" surface="bubble" callTarget={target} language="fr" />);
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));
  return host.querySelector<HTMLButtonElement>('[data-call-notice-action]');
};

describe('la bulle d’un appel en cours selon la présence de l’onglet (#24243)', () => {
  test('hors de l’appel : « Rejoindre »', async () => {
    const action = await mount();
    expect(action?.getAttribute('data-call-notice-action')).toBe('join');
    expect(action?.textContent).toBe('Rejoindre');
  });

  test('dans cet appel : « Vous êtes dans l’appel » au lieu de « Rejoindre »', async () => {
    callStore.setState({ call: callIn({ kind: 'connected' }) });
    const action = await mount();
    expect(action?.getAttribute('data-call-notice-action')).toBe('in-the-call');
    expect(action?.textContent).toBe('Vous êtes dans l’appel');
  });

  test('dans un AUTRE appel : « Rejoindre » reste proposé', async () => {
    callStore.setState({ call: callIn({ kind: 'connected' }, { callId: 'autre', conversationId: 'c-autre' }) });
    expect((await mount())?.getAttribute('data-call-notice-action')).toBe('join');
  });

  test('l’onglet sonne pour cet appel, ou vient de le finir : rien à proposer', async () => {
    callStore.setState({ call: callIn({ kind: 'incoming' }) });
    expect(await mount()).toBeNull();
    mounter.unmountAll();
    callStore.setState({ call: callIn({ kind: 'ended', reason: 'remote', detail: null }) });
    expect(await mount()).toBeNull();
  });
});

describe('callNoticeOffer', () => {
  test('la carte d’un appel terminé garde « Rappeler », quelle que soit la présence', () => {
    expect(callNoticeOffer('call-back', { live: false, presence: 'in-the-call' })).toBe('call-back');
  });

  test('en cours : la présence prime sur le geste, et ne retire que « Rejoindre »', () => {
    expect(callNoticeOffer(null, { live: true, presence: 'in-the-call' })).toBe('in-the-call');
    expect(callNoticeOffer('join', { live: true, presence: 'not-in' })).toBe('join');
    expect(callNoticeOffer('join', { live: true, presence: 'ringing-here' })).toBeNull();
    expect(callNoticeOffer('join', { live: true, presence: 'ended-here' })).toBeNull();
    expect(callNoticeOffer('call-back', { live: true, presence: 'ended-here' })).toBe('call-back');
  });
});
