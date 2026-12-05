import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useThreadSearchOpen } from './thread-search-open';
import { useThreadSearch, type ThreadSearch } from './use-thread-search';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

describe('l’ouverture de la recherche du fil se lit hors de l’en-tête', () => {
  test('ouvrir, refermer, puis démonter l’en-tête : le chrome du fil suit', () => {
    const seen: { search?: ThreadSearch; open?: boolean } = {};
    function Header() {
      seen.search = useThreadSearch({ conversationId: 'c-loupe', deps: {} as ConversationsDeps, search: async () => null });
      return null;
    }
    function Chrome() {
      seen.open = useThreadSearchOpen('c-loupe');
      return null;
    }
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(<><Header /><Chrome /></>));
    expect(seen.open).toBe(false);
    act(() => seen.search?.openSearch());
    expect(seen.open).toBe(true);
    act(() => seen.search?.close());
    expect(seen.open).toBe(false);
    act(() => seen.search?.openSearch());
    act(() => root.render(<Chrome />));
    expect(seen.open).toBe(false);
    act(() => root.unmount());
  });
});
