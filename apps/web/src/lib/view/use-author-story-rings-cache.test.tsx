import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { STORY_TRAY_QUERY_KEY, type StoryTrayPost } from '@/lib/api/stories';
import { storyViewedStore } from '@/lib/api/story-viewed-store';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useAuthorStoryRings, type StoryRingOf } from './use-author-story-rings';

/**
 * L'ANNEAU DE STORY LU DANS LE CACHE SEUL (#25271) — la plaque de la carte porte l'avatar complet, anneau compris,
 * sans demander le plateau : elle lit ce que le Flux ou la Lentille y ont déjà mis, dans le client qu'on lui remet, et
 * n'émet aucune requête. Rien en cache : aucun anneau, jamais un anneau qui apparaîtrait après un aller-retour.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

/* Le magasin des stories vues est un singleton du process : un autre fichier a pu y marquer « st-1 ». */
const viewedAvant = storyViewedStore.getState().ids;
beforeEach(() => storyViewedStore.setState({ ids: new Set<string>() }));
afterAll(() => storyViewedStore.setState({ ids: viewedAvant }));

const story = (id: string, authorId: string): StoryTrayPost => ({ id, type: 'STORY', createdAt: '2026-12-21T10:00:00Z', author: { id: authorId, username: authorId } });

function Probe({ client, seen }: { readonly client: QueryClient; readonly seen: (ringOf: StoryRingOf) => void }) {
  seen(useAuthorStoryRings({ id: 'moi', isAnonymous: false }, { client, cacheOnly: true }));
  return null;
}

describe('l’anneau lu dans le cache seul', () => {
  test('le plateau en cache donne l’anneau, sans aucune requête', async () => {
    const client = new QueryClient();
    client.setQueryData(STORY_TRAY_QUERY_KEY, [story('st-1', 'awa')]);
    const rings: StoryRingOf[] = [];
    await mount(<Probe client={client} seen={(ringOf) => rings.push(ringOf)} />);
    expect(rings.at(-1)?.('awa')).toEqual({ entryStoryId: 'st-1', unseen: true });
    expect(client.getQueryState(STORY_TRAY_QUERY_KEY)?.fetchStatus).toBe('idle');
  });

  test('rien en cache : aucun anneau, et rien ne part', async () => {
    const client = new QueryClient();
    const rings: StoryRingOf[] = [];
    await mount(<Probe client={client} seen={(ringOf) => rings.push(ringOf)} />);
    expect(rings.at(-1)?.('awa')).toBeUndefined();
    expect(client.getQueryState(STORY_TRAY_QUERY_KEY)?.fetchStatus ?? 'idle').toBe('idle');
  });
});
