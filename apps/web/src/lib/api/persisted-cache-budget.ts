import type { DehydratedState } from '@tanstack/react-query';

/**
 * LE CACHE RANGÉ TIENT DANS SA PLACE (#5790) — `localStorage` se partage : le
 * cache actif, ceux des comptes quittés, la session, les brouillons. Mesuré
 * (#18909) : vingt-cinq fils de deux pages en remplissaient 4,5 des ~5
 * millions de caractères, `setItem` levait, et RIEN n'était plus rangé.
 *
 * La mesure est en CARACTÈRES (`length`), l'unité que comptent les quotas des
 * navigateurs — pas en octets UTF-8. Le plafond laisse de la place à deux
 * comptes dans les 2,5 millions de Safari.
 */
export const MAX_PERSISTED_CHARS = 1_200_000;

type Entry = DehydratedState['queries'][number];
type Pages = { readonly pages: readonly unknown[]; readonly pageParams: readonly unknown[] };
export type Stringify = (value: unknown) => string | undefined;

/**
 * UNE DONNÉE INCHANGÉE NE SE RESÉRIALISE PAS — chaque écriture du cache
 * range le tout 250 ms plus tard ; sans cette mémoire, un accent posé sur un
 * message repassait tous les fils de la journée par `JSON.stringify` sur le
 * fil principal. TanStack rend un objet NEUF à chaque changement : son
 * identité suffit, et la mémoire part avec lui.
 */
export function createDataSerializer(stringify: Stringify): Stringify {
  const known = new WeakMap<object, string | undefined>();
  return (data) => {
    if (typeof data !== 'object' || data === null) return stringify(data);
    if (!known.has(data)) known.set(data, stringify(data));
    return known.get(data);
  };
}

const isDeep = (data: unknown): data is Pages =>
  typeof data === 'object' && data !== null && Array.isArray((data as Pages).pages) && (data as Pages).pages.length > 1 && Array.isArray((data as Pages).pageParams);

/** La première page d'une lecture paginée est toujours la plus récente : le reste se redemande en défilant. */
const presentOf = (data: unknown): unknown => (isDeep(data) ? { ...data, pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) } : data);

const entryJson = ({ state, ...entry }: Entry, dataJson: string | undefined, stringify: Stringify): string => {
  const { data: _data, ...rest } = state;
  return `${stringify(entry)?.slice(0, -1)},"state":${stringify(rest)?.slice(0, -1)}${dataJson === undefined ? '' : `,"data":${dataJson}`}}}`;
};

/**
 * Ce qui tient sous `limit` : tout, sinon la page présente de chaque lecture,
 * de la plus récemment lue à la plus ancienne. Seule la copie rangée est
 * bornée — la mémoire de l'onglet garde tout.
 */
export function boundedQueries(queries: readonly Entry[], limit: number, stringify: Stringify, dataJson: Stringify): string {
  const whole = queries.map((query) => entryJson(query, dataJson(query.state.data), stringify)).join(',');
  if (whole.length <= limit) return whole;
  const recentFirst = queries
    .map((query, position) => ({ query, position }))
    .sort((a, b) => b.query.state.dataUpdatedAt - a.query.state.dataUpdatedAt || b.position - a.position);
  const kept: string[] = [];
  let used = 0;
  for (const { query } of recentFirst) {
    const { data } = query.state;
    const json = entryJson(query, isDeep(data) ? stringify(presentOf(data)) : dataJson(data), stringify);
    if (used + json.length + 1 > limit) continue;
    used += json.length + 1;
    kept.push(json);
  }
  return kept.join(',');
}
