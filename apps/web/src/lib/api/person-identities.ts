import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';

import { observedPeople } from '@/lib/people/identity-refs';
import type { IdentityRef, KnownPeopleStore, ObservedPerson } from '@/lib/people/known-people-store';

import type { ApiFailure, ApiResult, HttpTransport } from './http';

/**
 * **LES IDENTITÉS PAR LOT** (#23274) — `users.identities` (`?ids=`)
 * (`services/gateway/src/routes/users/identities.ts`) : au plus
 * {@link IDENTITIES_BATCH} identifiants, une personne absente (inconnue, ou
 * qui a bloqué le lecteur) n'est pas dans la réponse. Réponse sous ETag fort :
 * les identifiants partent triés, pour qu'un même ensemble ait une même adresse.
 *
 * Le résolveur suit `IdentityRefResolver` (iOS) : il ne demande que les
 * versions inconnues ou périmées, par lots, une seule fois pour des demandes
 * concurrentes, et range ce qu'il apprend dans le cache. Un échec (réseau,
 * `429 IDENTITY_LOOKUP_BUDGET_EXCEEDED`, `503 IDENTITY_LOOKUP_BUDGET_UNAVAILABLE`)
 * n'est JAMAIS rejoué ici : il laisse le cache intact et remonte à l'appelant,
 * qui relit sa page sans la capacité (#23296).
 *
 * Une demande partie pour un compte quitté ne se rejoint pas (#26651) : le
 * transport ne règle jamais sa réponse (#8674), et la page qui l'attendrait au
 * retour ne s'afficherait plus. Le départ d'un compte vide le cache, ce qui
 * oublie avec lui les demandes en vol.
 */
export const IDENTITIES_BATCH = 100;

export type PersonIdentitiesLoad = (ids: readonly string[]) => Promise<ApiResult<readonly ObservedPerson[]>>;

export async function loadPersonIdentities(transport: HttpTransport, ids: readonly string[], signal?: AbortSignal): Promise<ApiResult<readonly ObservedPerson[]>> {
  const query = new URLSearchParams({ ids: [...new Set(ids)].sort().join(',') });
  const result = await transport.request<unknown>({
    method: 'GET',
    path: `${usersEndpoints.identities}?${query.toString()}`,
    ...(signal !== undefined ? { signal } : {}),
  });
  if (!result.ok) return result;
  const people = typeof result.data === 'object' && result.data !== null ? (result.data as { readonly people?: unknown }).people : undefined;
  return { ...result, data: observedPeople(Array.isArray(people) ? people : []).filter((person) => person.identityVersion !== undefined) };
}

export type IdentityResolver = {
  /** `null` quand tout ce qui manquait a été demandé avec succès ; sinon le premier échec. */
  readonly resolve: (refs: readonly IdentityRef[]) => Promise<ApiFailure | null>;
};

const batchesOf = (ids: readonly string[]): readonly (readonly string[])[] =>
  Array.from({ length: Math.ceil(ids.length / IDENTITIES_BATCH) }, (_, index) => ids.slice(index * IDENTITIES_BATCH, (index + 1) * IDENTITIES_BATCH));

export function createIdentityResolver(deps: { readonly store: KnownPeopleStore; readonly load: PersonIdentitiesLoad }): IdentityResolver {
  type Flights = Map<string, Promise<ApiFailure | null>>;
  let current: { readonly epoch: number; readonly flights: Flights } = { epoch: deps.store.epoch(), flights: new Map() };

  const flightsNow = (): Flights => {
    const epoch = deps.store.epoch();
    if (current.epoch !== epoch) current = { epoch, flights: new Map() };
    return current.flights;
  };

  const fetchBatch = async (ids: readonly string[]): Promise<ApiFailure | null> => {
    try {
      const result = await deps.load(ids);
      if (!result.ok) return result;
      deps.store.remember(result.data);
      return null;
    } catch (error) {
      return { ok: false, status: 0, error: error instanceof Error ? error.message : 'identities' };
    }
  };

  return {
    resolve: async (refs) => {
      const inFlight = flightsNow();
      const needed = deps.store.idsNeedingIdentity(refs);
      const pending = needed.flatMap((id) => {
        const running = inFlight.get(id);
        return running === undefined ? [] : [running];
      });
      const started = batchesOf(needed.filter((id) => !inFlight.has(id))).map((batch) => {
        const task = fetchBatch(batch).finally(() => batch.forEach((id) => inFlight.delete(id)));
        batch.forEach((id) => inFlight.set(id, task));
        return task;
      });
      const outcomes = await Promise.all([...started, ...new Set(pending)]);
      return outcomes.find((outcome): outcome is ApiFailure => outcome !== null) ?? null;
    },
  };
}
