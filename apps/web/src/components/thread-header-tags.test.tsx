import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Conversation } from '@/lib/api/types';
import { sessionStore, type AuthenticatedSession } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { SPLIT_QUERY } from '@/lib/view/split-query';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { appQueryClient } from '@/lib/api/query-client';
import { CONVERSATION_CATEGORIES_QUERY_KEY } from '@/lib/api/conversations';

import { ThreadHeader } from './thread-header';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let originalMatchMedia: typeof window.matchMedia;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/c/c-groupe' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  originalMatchMedia = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: query === SPLIT_QUERY,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  window.matchMedia = originalMatchMedia;
  sessionStore.setState({ session: { status: 'anonymous' } });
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
});

const mount = (node: ReactNode): HTMLDivElement => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(<div data-split-detail="">{node}</div>));
  return container;
};

const ACCOUNT = {
  status: 'authenticated',
  token: 'jwt',
  sessionToken: 's',
  expiresAt: Number.MAX_SAFE_INTEGER,
  user: { id: 'u-moi', username: 'moi', displayName: 'Moi' },
} as unknown as AuthenticatedSession;

const asAccount = () => sessionStore.setState({ session: ACCOUNT });

const CONVERSATION = {
  id: 'c-groupe',
  type: 'group',
  title: 'Équipe Lyon',
  status: 'active',
  visibility: 'private',
  isActive: true,
  memberCount: 12,
  participants: [],
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  unreadCount: 0,
} as unknown as Conversation;

const tagged = (preferences: Record<string, unknown>) => ({ ...CONVERSATION, userPreferences: [preferences] }) as unknown as Conversation;

const header = (conversation: Conversation, expanded: boolean) => (
  <ThreadHeader
    title="Équipe Lyon"
    accent="#0ea5e9"
    conversation={conversation}
    viewerId="u-moi"
    group
    otherUnread={0}
    expanded={expanded}
    onToggleExpanded={() => {}}
    currentRowTitle=""
    isAuto
    readingMenuRows={[]}
    onSelectReadingMode={() => {}}
    onResetReadingModeToAuto={() => {}}
  />
);

describe('l’en-tête déplié porte le favori et les étiquettes de la conversation, comme iOS', () => {
  test('le favori suit le titre, caché au lecteur d’écran', () => {
    asAccount();
    const el = mount(header(tagged({ reaction: '🔥' }), true));
    const reaction = el.querySelector('[data-thread-reaction]');
    expect(reaction?.textContent).toBe('🔥');
    expect(reaction?.getAttribute('aria-hidden')).toBe('true');
    expect(reaction?.closest('h1')).not.toBeNull();
  });

  test('la catégorie puis les étiquettes forment une rangée de puces qui défile ; aucune puce de chiffrement', () => {
    asAccount();
    appQueryClient.setQueryData(CONVERSATION_CATEGORIES_QUERY_KEY, [{ id: 'cat-1', name: 'Travail', order: 0, isExpanded: true }]);
    const el = mount(header(tagged({ categoryId: 'cat-1', tags: ['projet', 'urgent'] }), true));
    const row = el.querySelector('[data-thread-tags]');
    expect(row?.className).toContain('overflow-x-auto');
    expect([...(row?.querySelectorAll('[data-thread-tag]') ?? [])].map((chip) => chip.textContent)).toEqual(['Travail', 'projet', 'urgent']);
  });

  test('replié, ni favori ni étiquettes', () => {
    asAccount();
    const el = mount(header(tagged({ reaction: '🔥', tags: ['projet'] }), false));
    expect(el.querySelector('[data-thread-reaction]')).toBeNull();
    expect(el.querySelector('[data-thread-tags]')).toBeNull();
  });

  test('sans catégorie ni étiquette, aucune rangée', () => {
    asAccount();
    const el = mount(header(tagged({}), true));
    expect(el.querySelector('[data-thread-tags]')).toBeNull();
  });
});
