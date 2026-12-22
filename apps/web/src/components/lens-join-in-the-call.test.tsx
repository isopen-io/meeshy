import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { callStore, type ActiveCall, type CallPhase } from '@/lib/calls/call-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { LensJoinCallButton } from './lens-preview-line';

/**
 * #24243 — sur la ligne de liste, un appel dans lequel l'onglet EST déjà ne propose plus « Rejoindre » : la
 * pastille dit « Vous êtes dans l'appel » et son toucher ramène l'écran d'appel (jamais un second `join`).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

const callIn = (phase: CallPhase, overrides: Partial<ActiveCall> = {}): ActiveCall =>
  ({ callId: 'call-1', conversationId: 'c-1', media: 'audio', phase, display: 'pill', members: {}, remoteStreams: {}, captions: [], connectedAt: null, ...overrides }) as ActiveCall;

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
});

const REQUEST = { conversationId: 'c-1', callId: 'call-1', media: 'audio' as const, title: 'Awa', avatar: null, isGroup: false };

const mountButton = async (onJoin: () => void, onReturn: () => void = () => {}) =>
  mounter.mount(<LensJoinCallButton request={REQUEST} label="Rejoindre l’appel avec Awa" text="Rejoindre" insideText="Vous êtes dans l’appel" onJoin={onJoin} onReturn={onReturn} />);

describe('LensJoinCallButton selon la présence de l’onglet (#24243)', () => {
  test('hors de l’appel : « Rejoindre », et le geste joint', async () => {
    let joined = 0;
    const host = await mountButton(() => (joined += 1));
    const button = host.querySelector<HTMLButtonElement>('button[data-lens-join]')!;
    expect(button.textContent).toContain('Rejoindre');
    act(() => button.click());
    expect(joined).toBe(1);
  });

  test('dans l’appel de cette conversation : « Vous êtes dans l’appel », le toucher rouvre l’écran, aucun join', async () => {
    callStore.setState({ call: callIn({ kind: 'connected' }) });
    let joined = 0;
    let returned = 0;
    const host = await mountButton(() => (joined += 1), () => (returned += 1));
    const button = host.querySelector<HTMLButtonElement>('button[data-lens-join]')!;
    expect(button.textContent).toContain('Vous êtes dans l’appel');
    expect(button.getAttribute('aria-label')).toBe('Vous êtes dans l’appel');
    expect(button.getAttribute('data-lens-join-state')).toBe('in-the-call');
    act(() => button.click());
    expect(returned).toBe(1);
    expect(joined).toBe(0);
  });

  test('l’onglet sonne pour cet appel, ou vient de le finir : rien à proposer', async () => {
    callStore.setState({ call: callIn({ kind: 'incoming' }) });
    const ringing = await mountButton(() => {});
    expect(ringing.querySelector('button[data-lens-join]')).toBeNull();
    mounter.unmountAll();
    callStore.setState({ call: callIn({ kind: 'ended', reason: 'local', detail: null }) });
    const ended = await mountButton(() => {});
    expect(ended.querySelector('button[data-lens-join]')).toBeNull();
  });

  test('dans l’appel d’une AUTRE conversation : « Rejoindre » reste proposé', async () => {
    callStore.setState({ call: callIn({ kind: 'connected' }, { conversationId: 'c-2', callId: 'call-2' }) });
    const host = await mountButton(() => {});
    expect(host.querySelector('button[data-lens-join]')?.textContent).toContain('Rejoindre');
  });
});
