import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import type { Conversation } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { SPLIT_QUERY } from '@/lib/view/split-query';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadHeader } from './thread-header';

/**
 * LE « ‹ » D'UN FIL N'EMPILE JAMAIS LA LISTE (#18317) — sur un téléphone il
 * revient à l'écran d'origine ; à côté de la liste, il referme le fil (#10117).
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let originalMatchMedia: typeof window.matchMedia;
let originalBack: typeof window.history.back;
let wide = false;
let backs = 0;
let root: Root;
let container: HTMLDivElement;

const canGoBack = (value: boolean): void => {
  Object.defineProperty(window, 'navigation', { configurable: true, value: { canGoBack: value } });
};

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/c/c-groupe' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  originalMatchMedia = window.matchMedia;
  originalBack = window.history.back;
  window.matchMedia = ((query: string) => ({
    matches: wide && query === SPLIT_QUERY,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  window.history.back = () => {
    backs += 1;
  };
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  window.matchMedia = originalMatchMedia;
  window.history.back = originalBack;
  Reflect.deleteProperty(window, 'navigation');
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

beforeEach(() => {
  backs = 0;
  wide = false;
  window.history.replaceState(null, '', '/c/c-groupe');
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const CONVERSATION = {
  id: 'c-groupe',
  type: 'group',
  title: 'Équipe Lyon',
  memberCount: 12,
  participants: [],
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  unreadCount: 0,
} as unknown as Conversation;

const touchBack = (): { readonly pushed: number } => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() =>
    root.render(
      <ThreadHeader
        title="Équipe Lyon"
        accent="#0ea5e9"
        conversation={CONVERSATION}
        viewerId="u-moi"
        group
        otherUnread={0}
        expanded={false}
        onToggleExpanded={() => {}}
        readingMenuRows={[]}
        onSelectReadingMode={() => {}}
      />,
    ),
  );
  const before = window.history.length;
  act(() => container.querySelector<HTMLAnchorElement>('[data-thread-back]')?.click());
  return { pushed: window.history.length - before };
};

describe('le retour d’un fil', () => {
  test('ouvert depuis un écran de l’application, il recule l’historique et n’ouvre pas la liste par-dessus', () => {
    canGoBack(true);
    expect(touchBack().pushed).toBe(0);
    expect(backs).toBe(1);
    expect(window.location.pathname).toBe('/c/c-groupe');
  });

  test('ouvert par un lien profond, la liste prend sa place', () => {
    canGoBack(false);
    expect(touchBack().pushed).toBe(0);
    expect(backs).toBe(0);
    expect(window.location.pathname).toBe('/chats');
  });

  test('à côté de la liste, il referme le fil même si l’écran précédent est une autre conversation', () => {
    wide = true;
    canGoBack(true);
    expect(touchBack().pushed).toBe(0);
    expect(backs).toBe(0);
    expect(window.location.pathname).toBe('/chats');
  });
});
