import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { buildStoryCanvasEffects } from '@/lib/stories/story-document';
import { newTextLayer } from '@/lib/stories/studio-text';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FIXTURE_REMOVALS_STORAGE_KEY } from './fixture-story-removals';
import { createHttpTransport, type ApiResult } from './http';
import { deletePost } from './publication-actions';
import { loadStoryFeed, loadStoryPost, loadStoryTray } from './stories';
import { publishStory, resetFixtureStories } from './stories-publish';

/**
 * **UNE STORY SUPPRIMÉE EN FIXTURES NE REVIENT PAS À LA RELECTURE SUIVANTE** (#25872). Le corpus littéral des
 * fixtures resservait `st-mienne` à la première relecture du plateau ou du corpus du lecteur, et après un
 * rechargement de l'onglet : la suppression ne tenait que jusqu'à la requête suivante. Le registre repart vide à
 * chaque témoin (`src/test-support/fixture-story-removals-isolation.ts`).
 */

const servingFetch = (body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
const refusingFetch = (async () => {
  throw new Error('aucun appel réseau sous fixtures');
}) as unknown as typeof fetch;
const transport = createHttpTransport({ base: '', fetchImpl: refusingFetch });
const deps = { source: 'fixtures', transport } as const;

const idsOf = (result: ApiResult<readonly { readonly id: string }[]>): readonly string[] => (result.ok ? result.data.map((story) => story.id) : []);
const deleteMine = (postId = 'st-mienne') => deletePost({ postId, deps: { ...deps, queryClient: new QueryClient() } });

const publishFixtureStory = async (): Promise<string> => {
  const effects = buildStoryCanvasEffects({ texts: [newTextLayer({ id: 'text-1', language: 'fr', text: 'Bonjour' })] });
  if (effects === undefined || effects === null) throw new Error('aucun effet de story composé');
  const result = await publishStory({ ...deps, storyEffects: effects, mediaIds: [] });
  if (!result.ok) throw new Error('la publication en fixtures a échoué');
  return result.data.id;
};

describe('dans un onglet sans stockage de session', () => {
  test('le corpus des fixtures sert bien ma story avant toute suppression', async () => {
    expect(idsOf(await loadStoryTray(deps))).toContain('st-mienne');
  });

  test('après sa suppression, ni le plateau ni le corpus du lecteur ne la resservent', async () => {
    expect(await deleteMine()).toBe('done');

    expect(idsOf(await loadStoryTray(deps))).not.toContain('st-mienne');
    expect(idsOf(await loadStoryFeed(deps))).not.toContain('st-mienne');
    expect(idsOf(await loadStoryTray(deps))).toContain('st-amie-1');
  });

  test('après sa suppression, sa fiche répond comme la passerelle : introuvable', async () => {
    await deleteMine();

    const fiche = await loadStoryPost({ ...deps, postId: 'st-mienne' });
    expect(fiche.ok).toBe(false);
    expect(fiche.ok ? undefined : fiche.status).toBe(404);
  });
});

describe('dans un onglet qui a un stockage de session', () => {
  beforeAll(() => ensureHappyDomRegistered());
  afterAll(() => releaseHappyDomIfRegistered());

  test('la suppression est consignée pour la page suivante du même onglet', async () => {
    await deleteMine();

    const stored: unknown = JSON.parse(sessionStorage.getItem(FIXTURE_REMOVALS_STORAGE_KEY) ?? 'null');
    expect(stored).toEqual(['st-mienne']);
  });

  test('après un rechargement, ce que la page précédente a supprimé reste absent', async () => {
    sessionStorage.setItem(FIXTURE_REMOVALS_STORAGE_KEY, JSON.stringify(['st-mienne']));

    expect(idsOf(await loadStoryTray(deps))).not.toContain('st-mienne');
    expect(idsOf(await loadStoryFeed(deps))).not.toContain('st-mienne');
    expect((await loadStoryPost({ ...deps, postId: 'st-mienne' })).ok).toBe(false);
  });

  test('un registre illisible ne retire rien et ne lève pas', async () => {
    sessionStorage.setItem(FIXTURE_REMOVALS_STORAGE_KEY, '{pas du json');

    expect(idsOf(await loadStoryTray(deps))).toContain('st-mienne');
  });

  test('une story publiée après le rechargement sous un identifiant déjà supprimé est servie', async () => {
    const before = await publishFixtureStory();
    const next = `fx-story-${Number(before.replace('fx-story-', '')) + 1}`;
    sessionStorage.setItem(FIXTURE_REMOVALS_STORAGE_KEY, JSON.stringify([next]));

    expect(await publishFixtureStory()).toBe(next);
    expect(idsOf(await loadStoryTray(deps))).toContain(next);
    resetFixtureStories();
  });
});

describe('sur le chemin réseau réel', () => {
  test('le registre des fixtures ne filtre jamais ce que la passerelle sert', async () => {
    await deleteMine();
    const served = createHttpTransport({ base: '', fetchImpl: servingFetch({ success: true, data: [{ id: 'st-mienne' }] }) });

    expect(idsOf(await loadStoryTray({ source: 'gateway', transport: served }))).toEqual(['st-mienne']);
  });
});
