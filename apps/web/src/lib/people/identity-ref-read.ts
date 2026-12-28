import { CLIENT_CAPABILITIES } from '@/lib/api/capabilities';
import type { ApiResult } from '@/lib/api/http';
import type { IdentityResolver } from '@/lib/api/person-identities';

import { hydratedListRows, hydratedPeople, identityRefsIn, identityRefsOfListRows, observedPeople } from './identity-refs';
import type { IdentityRef, KnownPeopleStore } from './known-people-store';

/**
 * **LA LISTE LUE AVEC `identity-ref`** (#23274) — le seul endroit où le web
 * annonce la capacité, et donc le seul où il reçoit des personnes réduites :
 * `GET /conversations` (la page et le delta, `conversations.ts`,
 * `conversations-delta.ts`). La page réduite est rendue ENTIÈRE avant d'entrer
 * dans le cache de requêtes : chaque surface en aval (liste, fil, fiches,
 * hôtes de « Tu es où ? », `known-people-cache.ts`) lit la même charge
 * qu'avant, sans rien savoir de la réduction.
 *
 * 1. La page est lue avec l'en-tête ; ce qu'elle sert entier nourrit le cache.
 * 2. Les versions inconnues ou périmées sont demandées par lot (dans la requête
 *    de la liste : la liste en cache reste affichée pendant ce temps, aucun
 *    écran n'attend sur un cache non vide).
 * 3. Un refus d'identités (`429`, `503`, réseau) ou une personne que la route
 *    tait : la page est RELUE sans la capacité, le serveur la sert entière
 *    (#23296). Une relecture servie réduite malgré tout (le seau `api` du
 *    service worker, hors ligne, range par adresse) se résout dans le cache, ou
 *    ÉCHOUE : la requête garde alors ses données. Une page réduite n'écrase
 *    jamais un nom connu par du vide.
 */
export const IDENTITY_REF_CAPABILITY = 'identity-ref';

export const IDENTITY_REF_HEADER_VALUE = [...CLIENT_CAPABILITIES, IDENTITY_REF_CAPABILITY].join(',');

export type IdentityRefPort = {
  readonly enabled: boolean;
  readonly store: KnownPeopleStore;
  readonly resolver: IdentityResolver;
  /** Les personnes gardées sur l'appareil sont relues : attendu avant de demander au serveur celles qu'on connaît déjà. */
  readonly restored?: () => Promise<void>;
};

type ListRowShape = { readonly participants?: unknown; readonly lastMessage?: unknown };

export type ListRowsLens<T, R> = {
  readonly of: (data: T) => readonly R[];
  readonly with: (data: T, rows: readonly R[]) => T;
};

/** Ce qu'une lecture rend quand une personne réduite reste sans identité : rien n'entre dans le cache de requêtes. */
export const UNRESOLVED_IDENTITIES = 'IDENTITY_REFS_UNRESOLVED';

/** Comment une charge nomme ses personnes, et comment on les lui rend. */
type PeopleLens<T> = {
  readonly people: (data: T) => unknown;
  readonly refs: (data: T) => readonly IdentityRef[];
  readonly hydrate: (data: T, store: KnownPeopleStore) => { readonly data: T; readonly unresolved: readonly string[] };
};

function settled<T>(port: IdentityRefPort, result: ApiResult<T>, lens: PeopleLens<T>): ApiResult<T> {
  if (!result.ok) return result;
  port.store.remember(observedPeople(lens.people(result.data)));
  if (lens.refs(result.data).length === 0) return result;
  const { data, unresolved } = lens.hydrate(result.data, port.store);
  if (unresolved.length > 0) return { ok: false, status: 0, error: UNRESOLVED_IDENTITIES, code: UNRESOLVED_IDENTITIES };
  return { ...result, data };
}

async function readReduced<T>(port: IdentityRefPort | undefined, read: (announce: boolean) => Promise<ApiResult<T>>, lens: PeopleLens<T>): Promise<ApiResult<T>> {
  if (port === undefined || !port.enabled) return read(false);
  const result = await read(true);
  if (!result.ok) return result;
  const refs = lens.refs(result.data);
  if (refs.length > 0) await port.restored?.();
  const failure = refs.length === 0 ? null : await port.resolver.resolve(refs);
  const resolved = failure === null ? settled(port, result, lens) : null;
  if (resolved !== null && resolved.ok) return resolved;
  return settled(port, await read(false), lens);
}

export function readWithIdentityRefs<T, R extends ListRowShape>(
  port: IdentityRefPort | undefined,
  read: (announce: boolean) => Promise<ApiResult<T>>,
  lens: ListRowsLens<T, R>,
): Promise<ApiResult<T>> {
  return readReduced(port, read, {
    people: lens.of,
    refs: (data) => identityRefsOfListRows(lens.of(data)),
    hydrate: (data, store) => {
      const { rows, unresolved } = hydratedListRows(lens.of(data), store);
      return { data: lens.with(data, rows), unresolved };
    },
  });
}

/**
 * **MESSAGES, FIL, COMMENTAIRES** (#26651) — la même lecture, pour une charge dont une personne peut se trouver à
 * n'importe quelle profondeur. Chaque surface annonce SON jeton (`surface-identity-refs.ts`).
 */
export function readPeopleWithIdentityRefs<T>(port: IdentityRefPort | undefined, read: (announce: boolean) => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  return readReduced(port, read, {
    people: (data) => data,
    refs: (data) => identityRefsIn(data),
    hydrate: (data, store) => {
      const { value, unresolved } = hydratedPeople(data, store);
      return { data: value, unresolved };
    },
  });
}
