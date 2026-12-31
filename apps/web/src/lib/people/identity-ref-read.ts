import { CLIENT_CAPABILITIES } from '@/lib/api/capabilities';
import type { ApiResult } from '@/lib/api/http';
import type { IdentityResolver } from '@/lib/api/person-identities';

import { hydratedListRows, hydratedMessages, identityRefsOfListRows, identityRefsOfMessages, observedPeople, type HydratedRows } from './identity-refs';
import type { IdentityRef, KnownPeopleStore, ObservedPerson } from './known-people-store';

/**
 * **UNE PAGE LUE SANS LES IDENTITÉS DÉJÀ CONNUES** (#23274, #26651) — le seul
 * endroit où le web annonce une capacité `identity-ref`, et donc le seul où il
 * reçoit des personnes réduites : `GET /conversations` (la page et le delta) et
 * `GET …/messages` (la fenêtre récente, l'historique, la fenêtre ancrée, les
 * épinglés, l'index des médias), chaque liste de publications et de
 * commentaires (`api/feed-pages.ts`). Une capacité par surface : la passerelle ne
 * réduit que celle que l'appelant sait compléter. La page réduite est rendue
 * ENTIÈRE avant d'entrer dans le cache de requêtes : chaque surface en aval
 * (liste, fil, fiches, hôtes de « Tu es où ? », `known-people-cache.ts`) lit la
 * même charge qu'avant, sans rien savoir de la réduction.
 *
 * 1. La page est lue avec l'en-tête ; ce qu'elle sert entier nourrit le cache.
 * 2. Les versions inconnues ou périmées sont demandées par lot (dans la requête
 *    de la page : ce qui est en cache reste affiché pendant ce temps, aucun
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

/** La capacité des messages (#23294) : `identity-ref` ne couvre que la liste. */
export const MESSAGES_IDENTITY_REF_CAPABILITY = 'identity-ref-messages';

export type IdentityRefPort = {
  readonly enabled: boolean;
  readonly store: KnownPeopleStore;
  readonly resolver: IdentityResolver;
  /** Les personnes gardées sur l'appareil sont relues : attendu avant de demander au serveur celles qu'on connaît déjà. */
  readonly restored?: () => Promise<void>;
};

type ListRowShape = { readonly participants?: unknown; readonly lastMessage?: unknown };
type MessageRowShape = { readonly sender?: unknown };

/** Ce qu'une surface sait de ses lignes : qui y est réduit, comment les compléter, et ce qu'elles apprennent au cache. */
export type IdentitySurface<Row> = {
  readonly refs: (rows: readonly Row[]) => readonly IdentityRef[];
  readonly hydrated: <R extends Row>(rows: readonly R[], lookup: Pick<KnownPeopleStore, 'person'>) => HydratedRows<R>;
  readonly teaches: (rows: readonly Row[]) => readonly ObservedPerson[];
};

/** Les lignes qui ARRIVENT enseignent, chacune lue seule : relues plus tard dans la liste gardée, elles cèdent (`identity-refs.ts`). */
const LIST_ROWS: IdentitySurface<ListRowShape> = { refs: identityRefsOfListRows, hydrated: hydratedListRows, teaches: (rows) => rows.flatMap((row) => observedPeople(row)) };

/** Une fenêtre de messages n'apprend rien ici (loi de `SurfaceIdentityHydrator`, iOS) : le nom servi avec un auteur peut n'être que celui de cette conversation. */
export const MESSAGE_ROWS: IdentitySurface<MessageRowShape> = { refs: identityRefsOfMessages, hydrated: hydratedMessages, teaches: () => [] };

export type ListRowsLens<T, R> = {
  readonly of: (data: T) => readonly R[];
  readonly with: (data: T, rows: readonly R[]) => T;
};

/** Ce qu'une lecture rend quand une personne réduite reste sans identité : rien n'entre dans le cache de requêtes. */
export const UNRESOLVED_IDENTITIES = 'IDENTITY_REFS_UNRESOLVED';

function settled<T, R>(port: IdentityRefPort, result: ApiResult<T>, lens: ListRowsLens<T, R>, surface: IdentitySurface<R>): ApiResult<T> {
  if (!result.ok) return result;
  const rows = lens.of(result.data);
  port.store.remember(surface.teaches(rows));
  if (surface.refs(rows).length === 0) return result;
  const hydrated = surface.hydrated(rows, port.store);
  if (hydrated.unresolved.length > 0) return { ok: false, status: 0, error: UNRESOLVED_IDENTITIES, code: UNRESOLVED_IDENTITIES };
  return { ...result, data: lens.with(result.data, hydrated.rows) };
}

/** Une page de n'importe quelle surface : lue réduite, complétée, relue entière quand une identité manque. Capacité coupée, elle est lue entière et enseigne quand même : relue plus tard dans la liste gardée, elle céderait. */
export async function readSurfaceWithIdentityRefs<T, R>(
  port: IdentityRefPort | undefined,
  read: (announce: boolean) => Promise<ApiResult<T>>,
  lens: ListRowsLens<T, R>,
  surface: IdentitySurface<R>,
): Promise<ApiResult<T>> {
  if (port === undefined) return read(false);
  if (!port.enabled) return settled(port, await read(false), lens, surface);
  const result = await read(true);
  if (!result.ok) return result;
  const refs = surface.refs(lens.of(result.data));
  if (refs.length > 0) await port.restored?.();
  const failure = refs.length === 0 ? null : await port.resolver.resolve(refs);
  const resolved = failure === null ? settled(port, result, lens, surface) : null;
  if (resolved !== null && resolved.ok) return resolved;
  return settled(port, await read(false), lens, surface);
}

export const readWithIdentityRefs = <T, R extends ListRowShape>(
  port: IdentityRefPort | undefined,
  read: (announce: boolean) => Promise<ApiResult<T>>,
  lens: ListRowsLens<T, R>,
): Promise<ApiResult<T>> => readSurfaceWithIdentityRefs(port, read, lens, LIST_ROWS);
