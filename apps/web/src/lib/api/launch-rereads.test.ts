import { describe, expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

import { ENGAGEMENT_PROGRESS_FIXTURE } from './engagement-fixture';
import { ENGAGEMENT_PROGRESS_QUERY_KEY, ambientEngagementQueryOptions } from './engagement';
import type { HttpRequest, HttpTransport } from './http';
import { ONBOARDING_QUERY_KEY, onboardingQueryOptions, onboardingStaleTime, rereadsOnboardingOnMount, type OnboardingState } from './onboarding';

/**
 * **CE QUI NE SE RELIT PLUS AU MONTAGE** (#26652) — la progression en marge d'un écran, et un parcours d'accueil que
 * l'atterrissage vient de lire ou qui est fini.
 */

const MINUTE = 60_000;

function serving(data: unknown) {
  const paths: string[] = [];
  const transport = { request: async ({ path }: HttpRequest) => (paths.push(path), { ok: true, data }) } as unknown as HttpTransport;
  return { paths, client: new QueryClient(), deps: { source: 'gateway' as const, transport } };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

const mounting = async (client: QueryClient, options: ConstructorParameters<typeof QueryObserver>[1]) => {
  const stop = new QueryObserver(client, options).subscribe(() => undefined);
  await settle();
  stop();
};

describe('la progression en marge', () => {
  test('la barre, l’alerte photo et ma fiche ouvertes l’une après l’autre : UNE lecture ; un événement en relance une', async () => {
    const { client, deps, paths } = serving(ENGAGEMENT_PROGRESS_FIXTURE);
    for (let screen = 0; screen < 3; screen += 1) await mounting(client, ambientEngagementQueryOptions(deps) as never);
    expect(paths).toHaveLength(1);
    await client.invalidateQueries({ queryKey: ENGAGEMENT_PROGRESS_QUERY_KEY });
    await mounting(client, ambientEngagementQueryOptions(deps) as never);
    expect(paths).toHaveLength(2);
  });
});

describe('le parcours d’accueil', () => {
  const state = (over: Partial<OnboardingState> = {}): OnboardingState => ({
    eligible: true,
    completedAt: null,
    seenSteps: [],
    prefilledSteps: [],
    globalConversationId: 'g1',
    protectedRegime: false,
    storyDefaultVisibility: 'public',
    suggestions: [],
    ...over,
  });
  const readsOnMount = async (held: OnboardingState, age: number) => {
    const { client, deps, paths } = serving({ ...held });
    client.setQueryData(ONBOARDING_QUERY_KEY, held, { updatedAt: Date.now() - age });
    await mounting(client, { ...onboardingQueryOptions(deps), staleTime: onboardingStaleTime, refetchOnMount: rereadsOnboardingOnMount } as never);
    return paths.length;
  };

  test('l’état que l’atterrissage vient de lire ne repart pas ; une minute après, il est relu (#7910)', async () => {
    expect(await readsOnMount(state(), 500)).toBe(0);
    expect(await readsOnMount(state(), MINUTE)).toBe(1);
  });

  test('un parcours terminé ne se relit jamais', async () => {
    expect(await readsOnMount(state({ completedAt: '2026-09-24T10:00:00.000Z' }), 60 * MINUTE)).toBe(0);
  });
});
