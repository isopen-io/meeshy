import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { Conversation } from '@/lib/api/types';
import { callStore, type ActiveCall, type CallPhase } from '@/lib/calls/call-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { LensJoinCallButton } from './lens-preview-line';
import { LensRow } from './lens-row';

/**
 * #24243 — sur la ligne de liste, un appel dans lequel l'onglet EST déjà ne propose plus « Joindre » : la
 * pastille dit « Dedans » (iOS `LiveCallSelfCopy.inTheCallShort`, #24305), le lecteur d'écran entend
 * « Vous êtes dans l'appel » puis « Revenir à l'appel », et son toucher ramène l'écran d'appel (jamais un second `join`).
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

const INSIDE = { text: 'Dedans', label: 'Vous êtes dans l’appel', hint: 'Revenir à l’appel' };

const mountButton = async (onJoin: () => void, onReturn: () => void = () => {}) =>
  mounter.mount(<LensJoinCallButton request={REQUEST} label="Rejoindre l’appel avec Awa" text="Joindre" inside={INSIDE} onJoin={onJoin} onReturn={onReturn} />);

describe('LensJoinCallButton selon la présence de l’onglet (#24243)', () => {
  test('hors de l’appel : « Joindre », et le geste joint', async () => {
    let joined = 0;
    const host = await mountButton(() => (joined += 1));
    const button = host.querySelector<HTMLButtonElement>('button[data-lens-join]')!;
    expect(button.textContent).toBe('Joindre');
    expect(button.getAttribute('aria-label')).toBe('Rejoindre l’appel avec Awa');
    expect(button.hasAttribute('aria-description')).toBe(false);
    act(() => button.click());
    expect(joined).toBe(1);
  });

  test('dans l’appel de cette conversation : « Dedans », le toucher rouvre l’écran, aucun join', async () => {
    callStore.setState({ call: callIn({ kind: 'connected' }) });
    let joined = 0;
    let returned = 0;
    const host = await mountButton(() => (joined += 1), () => (returned += 1));
    const button = host.querySelector<HTMLButtonElement>('button[data-lens-join]')!;
    expect(button.textContent).toBe('Dedans');
    expect(button.getAttribute('aria-label')).toBe('Vous êtes dans l’appel');
    expect(button.getAttribute('aria-description')).toBe('Revenir à l’appel');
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

  test('dans l’appel d’une AUTRE conversation : « Joindre » reste proposé', async () => {
    callStore.setState({ call: callIn({ kind: 'connected' }, { conversationId: 'c-2', callId: 'call-2' }) });
    const host = await mountButton(() => {});
    expect(host.querySelector('button[data-lens-join]')?.textContent).toBe('Joindre');
  });
});

/**
 * #24306 — la pastille dit son état par sa COULEUR, comme iOS (`ConversationPreviewLine.swift`) : capsule pleine en
 * primaire pour « Joindre », au vert de la ligne pour « Dedans ». Des RÔLES du design system, jamais une couleur
 * écrite ici : `check-jetons.mjs` tient l'AA de chaque paire (encre, fond) dans les deux schémas.
 */
describe('LensJoinCallButton : la couleur dit l’état (#24306)', () => {
  const pillOf = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-lens-join-pill]')!;

  test('« Joindre » : capsule pleine primaire, encre et anneau de la primaire', async () => {
    const pill = pillOf(await mountButton(() => {}));
    expect(pill.classList.contains('bg-brand')).toBe(true);
    expect(pill.classList.contains('text-on-brand')).toBe(true);
    expect(pill.classList.contains('bg-ok')).toBe(false);
    expect(pill.style.color).toBe('');
    expect(pill.style.backgroundColor).toBe('');
    expect(pill.closest('button')?.style.outlineColor).toBe('var(--color-brand)');
  });

  test('« Dedans » : capsule pleine verte, encre et anneau du vert', async () => {
    callStore.setState({ call: callIn({ kind: 'connected' }) });
    const pill = pillOf(await mountButton(() => {}));
    expect(pill.classList.contains('bg-ok')).toBe(true);
    expect(pill.classList.contains('text-on-state')).toBe(true);
    expect(pill.classList.contains('bg-brand')).toBe(false);
    expect(pill.style.color).toBe('');
    expect(pill.style.backgroundColor).toBe('');
    expect(pill.closest('button')?.style.outlineColor).toBe('var(--color-ok)');
  });

  test('la pastille ne dit qu’un MOT : le logo d’appel vit en tête de ligne, jamais une seconde fois ici', async () => {
    const video = await mounter.mount(
      <LensJoinCallButton request={{ ...REQUEST, media: 'video' }} label="Rejoindre l’appel avec Awa" text="Joindre" inside={INSIDE} onJoin={() => {}} onReturn={() => {}} />,
    );
    expect(pillOf(video).querySelector('svg')).toBeNull();
    expect(pillOf(video).textContent).toBe('Joindre');
    mounter.unmountAll();
    callStore.setState({ call: callIn({ kind: 'connected' }) });
    const inside = pillOf(await mountButton(() => {}));
    expect(inside.querySelector('svg')).toBeNull();
    expect(inside.textContent).toBe('Dedans');
  });
});

describe('LensRow pose les mots du catalogue sur la pastille (#24243, iOS `LiveCallSelfCopy`)', () => {
  const conversation = {
    id: 'c-1',
    type: 'group',
    status: 'active',
    visibility: 'private',
    isActive: true,
    memberCount: 3,
    participants: [],
    createdAt: new Date('2026-12-18T09:00:00.000Z'),
    updatedAt: new Date('2026-12-18T09:00:00.000Z'),
    unreadCount: 0,
    title: 'Équipe',
    lastMessageAt: new Date('2026-12-18T09:00:00.000Z'),
    activeCall: { id: 'call-1', kind: 'audio', participantCount: 3, startedAt: '2026-12-18T09:58:00.000Z' },
  } as unknown as Conversation;

  const mountRow = () =>
    mounter.mount(<LensRow conversation={conversation} languages={['fr']} viewerId="u-viewer" flags={{ isPinned: false, isMuted: false, isArchived: false }} unreadCount={0} onRowAction={() => {}} interfaceLanguage="fr" />);

  test('dans l’appel de la rangée : « Dedans » à l’œil, la phrase et le retour au lecteur d’écran', async () => {
    callStore.setState({ call: callIn({ kind: 'connected' }) });
    const join = (await mountRow()).querySelector<HTMLButtonElement>('button[data-lens-join]');
    expect(join?.textContent).toBe('Dedans');
    expect(join?.getAttribute('aria-label')).toBe('Vous êtes dans l’appel');
    expect(join?.getAttribute('aria-description')).toBe('Revenir à l’appel');
  });

  test('hors de l’appel : « Joindre », le mot d’iOS (`call.list.enter`, #25693), nommé avec la conversation', async () => {
    const join = (await mountRow()).querySelector<HTMLButtonElement>('button[data-lens-join]');
    expect(join?.textContent).toBe('Joindre');
    expect(join?.getAttribute('aria-label')).toBe('Rejoindre l’appel avec Équipe');
  });
});
