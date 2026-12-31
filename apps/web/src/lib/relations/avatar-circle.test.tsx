import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { act, useState } from 'react';

import type { RelationLevel } from '@meeshy/shared/types/relation';

import { FRIENDS_QUERY_PREFIX } from '@/lib/api/friends-keys';
import type { HttpTransport } from '@/lib/api/http';
import { RELATION_LINKS_QUERY_KEY, relationLinksQueryOptions, type RelationDeps } from '@/lib/api/relations';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useAvatarCircle } from './avatar-circle';

/**
 * UN AVATAR REGARDE MES LIENS, IL NE LES LIT PAS (#26653) — toutes les surfaces partagent UNE entrée de `GET /relations`,
 * qu'une demande acceptée, une montée de cran et chaque reconnexion périment. TanStack relit alors par la dernière
 * fonction posée sur l'entrée : celle d'un avatar qui venait de se repeindre rendait le cache à lui-même, sans requête,
 * et la liste passait pour fraîche cinq minutes de plus.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, settle, settleUntil, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const ADA = 'a'.repeat(24);
const BOB = 'b'.repeat(24);

const linksAt = (ada: RelationLevel, bob: RelationLevel) => [
  { userId: ADA, effectiveLevel: ada, grantedByMe: ada },
  { userId: BOB, effectiveLevel: bob, grantedByMe: bob },
];

describe('la pastille de cercle d’un avatar', () => {
  test('un avatar repeint seul ne retient pas la relecture qu’un événement demande', async () => {
    const client = new QueryClient();
    const paths: string[] = [];
    const transport = {
      request: async ({ path }: { readonly path: string }) => {
        paths.push(path);
        return { ok: true as const, status: 200, data: linksAt(paths.length === 1 ? 'FRIEND' : 'CLOSE', 'FRIEND') };
      },
    } as unknown as HttpTransport;
    const deps: RelationDeps = { source: 'gateway', transport };
    const Badge = () => {
      const [beat, setBeat] = useState(0);
      return (
        <button type="button" onClick={() => setBeat(beat + 1)}>
          {`${useAvatarCircle(ADA, client)?.level ?? 'aucun'} ${beat}`}
        </button>
      );
    };
    const Screen = () => {
      useQuery(relationLinksQueryOptions(deps), client);
      return <Badge />;
    };
    const host = await mount(<Screen />);
    await settleUntil(() => host.textContent === 'FRIEND 0', 'le niveau servi');

    await act(async () => host.querySelector('button')?.click());
    expect(host.textContent).toBe('FRIEND 1');
    await act(async () => client.invalidateQueries({ queryKey: FRIENDS_QUERY_PREFIX }));

    await settleUntil(() => host.textContent === 'CLOSE 1', 'le niveau monté');
    expect(paths).toEqual(['/api/v1/relations', '/api/v1/relations']);
  });

  test('elle suit le niveau de SA personne, et ne se repeint pas pour celui d’une autre', async () => {
    const client = new QueryClient();
    const painted: string[] = [];
    const Badge = () => {
      const level = useAvatarCircle(ADA, client)?.level ?? 'aucun';
      painted.push(level);
      return <span>{level}</span>;
    };
    const host = await mount(<Badge />);
    const serve = async (ada: RelationLevel, bob: RelationLevel) => {
      await act(async () => void client.setQueryData(RELATION_LINKS_QUERY_KEY, linksAt(ada, bob)));
      await settle();
    };

    await serve('FRIEND', 'FRIEND');
    await serve('FRIEND', 'CLOSE');
    await serve('CLOSE', 'CLOSE');
    expect(painted).toEqual(['aucun', 'FRIEND', 'CLOSE']);

    await act(async () => client.removeQueries({ queryKey: RELATION_LINKS_QUERY_KEY }));
    await settleUntil(() => host.textContent === 'aucun', 'plus aucun lien servi');
  });
});
