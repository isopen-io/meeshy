import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { act } from 'react';

import { RELATION_LINKS_QUERY_KEY } from '@/lib/api/friends-keys';
import type { HttpTransport } from '@/lib/api/http';
import { avatarCircleOf } from '@/lib/relations/avatar-circle';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { AvatarCirclesHost } from './avatar-circles-host';

/**
 * LES CERCLES DES AVATARS, CHARGÉS AU DÉMARRAGE (spec 2026-12-06 § 3) — la pastille de cercle lit le cache de « Mes
 * cercles » sans jamais rien demander : sans cet hôte, elle n'apparaissait qu'après une visite de l'écran. Il relit
 * `GET /relations` UNE fois au démarrage d'un compte connecté, quand le cache persisté est périmé — jamais une requête
 * par avatar, et rien quand le cache est frais.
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

const ADA = 'b'.repeat(24);

function countingDeps() {
  const paths: string[] = [];
  const transport = {
    request: async ({ path }: { readonly path: string }) => {
      paths.push(path);
      return { ok: true as const, status: 200, data: [{ userId: ADA, effectiveLevel: 'CLOSE', grantedByMe: 'CLOSE' }] };
    },
  } as unknown as HttpTransport;
  return { paths, deps: { source: 'gateway' as const, transport } };
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 10)));

describe('les cercles des avatars au démarrage', () => {
  test('un cache vide se remplit d’UNE lecture de « Mes cercles », et la pastille s’en déduit', async () => {
    const client = new QueryClient();
    const { paths, deps } = countingDeps();
    await mount(<AvatarCirclesHost client={client} deps={deps} />);
    await settle();
    expect(paths).toEqual(['/api/v1/relations']);
    expect(avatarCircleOf(client.getQueryData(RELATION_LINKS_QUERY_KEY), ADA, 'fr')?.level).toBe('CLOSE');
  });

  test('un cache frais ne relit rien', async () => {
    const client = new QueryClient();
    client.setQueryData(RELATION_LINKS_QUERY_KEY, [], { updatedAt: Date.now() });
    const { paths, deps } = countingDeps();
    await mount(<AvatarCirclesHost client={client} deps={deps} />);
    await settle();
    expect(paths).toEqual([]);
  });
});
