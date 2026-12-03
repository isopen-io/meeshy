import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { fixtureSetContactName, resetFixtureFriendsForTests } from '@/lib/api/fixtures-friends';
import { VIEWER_ID } from '@/lib/api/fixtures';
import type { HttpTransport } from '@/lib/api/http';
import { loadConversationManageCatalog } from '@/lib/i18n-conversation-manage-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { AddMembersSheet } from './conversation-add-members-sheet';

/**
 * « AJOUTER DES MEMBRES » — un ami s'y lit sous le nom que je lui donne
 * (#21417), son identifiant restant dessous.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadConversationManageCatalog('fr');
});

afterEach(() => {
  mounter.unmountAll();
  resetFixtureFriendsForTests();
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mountSheet = async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await mounter.mount(
    <QueryClientProvider client={queryClient}>
      <AddMembersSheet
        conversationId="c1"
        members={[]}
        viewerId={VIEWER_ID}
        accent="#6366f1"
        deps={{ source: 'fixtures', transport: {} as HttpTransport }}
        language="fr"
        onClose={() => undefined}
        onDone={() => undefined}
      />
    </QueryClientProvider>,
  );
  await mounter.settle();
};

const candidate = (userId: string) => document.querySelector<HTMLButtonElement>(`[data-add-member-candidate="${userId}"]`);

describe('AddMembersSheet', () => {
  test('un ami se lit sous son nom de profil', async () => {
    await mountSheet();
    expect(candidate('u-bruno')?.textContent).toContain('Bruno Laurent');
  });

  test('un ami renommé se lit sous le nom que je lui donne, son identifiant dessous', async () => {
    fixtureSetContactName('u-bruno', 'Tonton Bruno');
    await mountSheet();
    expect(candidate('u-bruno')?.textContent).toContain('Tonton Bruno');
    expect(candidate('u-bruno')?.textContent).not.toContain('Bruno Laurent');
    expect(candidate('u-bruno')?.textContent).toContain('@bruno.laurent');
  });
});
