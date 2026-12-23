import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Conversation, Participant } from '@/lib/api/types';
import { appQueryClient } from '@/lib/api/query-client';
import { RELATION_LINKS_QUERY_KEY } from '@/lib/api/relations';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import { callStore, type ActiveCall } from '@/lib/calls/call-store';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadHeader } from './thread-header';

/**
 * PENDANT UN APPEL ICI, L'EN-TÊTE NE GARDE QUE LE COMPTEUR ET LA RECHERCHE (#24155, miroir
 * iOS `CallHeaderSnapshot.hostsCall`) — ni appel, ni Bring, ni talkie : le
 * compteur ramène à l'appel (#24161), le bandeau s'effaçant dans la conversation. Un appel tenu
 * dans une AUTRE conversation ne retire rien.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/c/c-direct' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await loadNotificationRowCatalog('fr');
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
  sessionStore.setState({ session: { status: 'anonymous' } });
  callStore.setState({ call: null });
  appQueryClient.clear();
});

const mount = (node: ReactNode): HTMLDivElement => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(node));
  return container;
};

const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
} as unknown as AuthenticatedSession;

const participant = (id: string, name: string): Participant =>
  ({
    id: `p-${id}`,
    conversationId: 'c-direct',
    userId: `u-${id}`,
    type: 'user',
    displayName: name,
    role: 'member',
    language: 'fr',
    isActive: true,
    isOnline: false,
    joinedAt: new Date('2026-01-01'),
    user: { id: `u-${id}`, username: id, displayName: name },
  }) as Participant;

const DIRECT = {
  id: 'c-direct',
  type: 'direct',
  title: 'Nour Haddad',
  status: 'active',
  visibility: 'private',
  isActive: true,
  memberCount: 2,
  participants: [participant('nour', 'Nour Haddad'), participant('moi', 'Moi Même')],
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  unreadCount: 0,
  lastMessageAt: new Date('2026-10-12T09:00:00.000Z'),
} as unknown as Conversation;

const header = (conversation: Conversation) => (
  <ThreadHeader
    title="Nour Haddad"
    accent="#0ea5e9"
    conversation={conversation}
    viewerId="u-moi"
    group={false}
    otherUnread={0}
    expanded={false}
    onToggleExpanded={() => {}}
    onOpenDetails={() => {}}
    readingMenuRows={[]}
    onSelectReadingMode={() => {}}
  />
);

const settle = async () => {
  for (const _ of [0, 1, 2, 3]) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
};

const connectedCall = (conversationId: string): ActiveCall => ({
  callId: 'call-1',
  conversationId,
  media: 'audio',
  direction: 'outgoing',
  isGroup: false,
  title: 'Nour Haddad',
  avatar: null,
  callerName: null,
  phase: { kind: 'connected' },
  connectedAt: 0,
  endedDurationSec: null,
  micMuted: false,
  cameraOn: false,
  facing: 'user',
  screenSharing: false,
  members: {},
  display: 'bubble',
  localStream: null,
  remoteStreams: {},
  captions: [],
  captionsMode: 'off',
  captionPeers: [],
  preview: null,
  previewed: false,
  transcription: 'idle',
  initiatorId: null,
  invitedBy: null,
  quality: null,
});

const liveCallIn = (conversationId: string) =>
  act(() => {
    callStore.setState({ call: connectedCall(conversationId) });
  });

const actions = (node: HTMLElement) => node.querySelector('.thread-header-actions');

describe('l’en-tête d’une conversation qui tient l’appel en cours', () => {
  test('hors appel, l’appel est offert à côté de la loupe', async () => {
    sessionStore.setState({ session: ACCOUNT });
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, []);
    const node = mount(header(DIRECT));
    await settle();
    expect(node.querySelector('[data-thread-call]')).not.toBeNull();
    expect(node.querySelector('[data-thread-search-toggle]')).not.toBeNull();
  });

  test('pendant l’appel ICI, il ne reste que le compteur et la loupe dans la grappe', async () => {
    sessionStore.setState({ session: ACCOUNT });
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, []);
    liveCallIn('c-direct');
    const node = mount(header(DIRECT));
    await settle();
    expect(node.querySelector('[data-thread-call]')?.getAttribute('data-thread-call')).toBe('return');
    expect(node.querySelector('[data-thread-call]')?.getAttribute('aria-label')).toBe('Revenir à l’appel');
    expect(node.querySelector('[data-thread-call-clock]')?.textContent).toMatch(/\d:\d\d/);
    expect(node.querySelector('[data-testid="conversation-header-bring"]')).toBeNull();
    const cluster = actions(node);
    expect(cluster?.querySelectorAll('button').length).toBe(2);
    expect(cluster?.querySelector('[data-thread-search-toggle]')).not.toBeNull();
  });

  test('un appel tenu dans une autre conversation laisse l’appel offert ici', async () => {
    sessionStore.setState({ session: ACCOUNT });
    appQueryClient.setQueryData(RELATION_LINKS_QUERY_KEY, []);
    liveCallIn('c-ailleurs');
    const node = mount(header(DIRECT));
    await settle();
    expect(node.querySelector('[data-thread-call]')).not.toBeNull();
  });
});
