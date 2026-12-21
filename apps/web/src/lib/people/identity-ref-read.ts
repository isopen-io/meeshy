import { CLIENT_CAPABILITIES } from '@/lib/api/capabilities';
import type { ApiResult } from '@/lib/api/http';
import type { IdentityResolver } from '@/lib/api/person-identities';

import { hydratedListRows, identityRefsOfListRows, observedPeople } from './identity-refs';
import type { KnownPeopleStore } from './known-people-store';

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
};

type ListRowShape = { readonly participants?: unknown; readonly lastMessage?: unknown };

export type ListRowsLens<T, R> = {
  readonly of: (data: T) => readonly R[];
  readonly with: (data: T, rows: readonly R[]) => T;
};

/** Ce qu'une lecture rend quand une personne réduite reste sans identité : rien n'entre dans le cache de requêtes. */
export const UNRESOLVED_IDENTITIES = 'IDENTITY_REFS_UNRESOLVED';

function settled<T, R extends ListRowShape>(port: IdentityRefPort, result: ApiResult<T>, lens: ListRowsLens<T, R>): ApiResult<T> {
  if (!result.ok) return result;
  const rows = lens.of(result.data);
  port.store.remember(observedPeople(rows));
  if (identityRefsOfListRows(rows).length === 0) return result;
  const hydrated = hydratedListRows(rows, port.store);
  if (hydrated.unresolved.length > 0) return { ok: false, status: 0, error: UNRESOLVED_IDENTITIES, code: UNRESOLVED_IDENTITIES };
  return { ...result, data: lens.with(result.data, hydrated.rows) };
}

export async function readWithIdentityRefs<T, R extends ListRowShape>(
  port: IdentityRefPort | undefined,
  read: (announce: boolean) => Promise<ApiResult<T>>,
  lens: ListRowsLens<T, R>,
): Promise<ApiResult<T>> {
  if (port === undefined || !port.enabled) return read(false);
  const result = await read(true);
  if (!result.ok) return result;
  const refs = identityRefsOfListRows(lens.of(result.data));
  const failure = refs.length === 0 ? null : await port.resolver.resolve(refs);
  const resolved = failure === null ? settled(port, result, lens) : null;
  if (resolved !== null && resolved.ok) return resolved;
  return settled(port, await read(false), lens);
}
