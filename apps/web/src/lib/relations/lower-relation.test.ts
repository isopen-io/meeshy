import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import type { ApiResult, HttpTransport } from '@/lib/api/http';
import { RELATION_LINKS_QUERY_KEY, type RelationLink } from '@/lib/api/relations';

import { performLowerRelation } from './lower-relation';

/**
 * RÉTROGRADER UN LIEN NE FAIT PAS OUBLIER QUI C'EST (#26653) — `POST /relations/:userId/level` rend le lien NU : la
 * personne que « Mes cercles » nommait par ce lien garde son nom, sans relire sa fiche (iso `RelationsRepository.lower`).
 */
const ADA = '64b000000000000000000001';
const person = { id: ADA, username: 'ada', displayName: 'Ada Lovelace', avatar: null };
const held: RelationLink = {
  userId: ADA,
  effectiveLevel: 'CLOSE',
  grantedByMe: 'CLOSE',
  since: null,
  progress: { activeWeeks: 4, needed: null, missing: [] },
  eligibleFor: null,
};
const lowered: RelationLink = { userId: ADA, effectiveLevel: 'FRIEND', grantedByMe: 'FRIEND', since: null, progress: { activeWeeks: 4, needed: 4, missing: [] }, eligibleFor: null };

const lowerFrom = async (link: RelationLink) => {
  const queryClient = new QueryClient();
  queryClient.setQueryData(RELATION_LINKS_QUERY_KEY, [link]);
  const transport = { request: async (): Promise<ApiResult<unknown>> => ({ ok: true, data: lowered }) } as unknown as HttpTransport;
  const outcome = await performLowerRelation({ userId: ADA, level: 'FRIEND', deps: { source: 'gateway', transport, queryClient } });
  return { outcome, link: queryClient.getQueryData<readonly RelationLink[]>(RELATION_LINKS_QUERY_KEY)?.[0] };
};

describe('performLowerRelation', () => {
  test('le lien servi remplace le niveau et garde la personne', async () => {
    expect(await lowerFrom({ ...held, identity: person })).toEqual({ outcome: 'done', link: { ...lowered, identity: person } });
  });

  test('un lien que rien ne nommait reste sans nom', async () => {
    expect(Object.keys((await lowerFrom(held)).link ?? {})).not.toContain('identity');
  });
});
