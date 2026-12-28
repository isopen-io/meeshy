import type { QueryClient, QueryFilters } from '@tanstack/react-query';

/**
 * **QUAND CETTE LISTE A-T-ELLE ÉTÉ LUE EN ENTIER ?** (#26655) — une relecture partielle (la tête du fil, le delta des
 * stories) ne dit pas tout : une story sortie de mon audience, une publication retirée plus bas ne s'annoncent pas. Chaque
 * liste se relit donc entière au lancement — ce que rend le stockage de l'appareil n'a jamais été relu ici —, puis à
 * intervalle long (un quart d'heure, moins pour les stories), et chaque fois qu'un geste le demande (`rereadWhole`).
 */
export const WHOLE_READ_INTERVAL_MS = 15 * 60_000;

/** Une requête n'est ici qu'une CLÉ : son type suit ses données, et une liste typée ne passerait pas pour une `Query` nue. */
type ReadKey = object;

const reads = new WeakMap<ReadKey, number>();

export const wholeReadOf = (query: ReadKey): number | undefined => reads.get(query);

export const noteWholeRead = (query: ReadKey, at: number): void => void reads.set(query, at);

/** La prochaine relecture de cette liste sera entière. */
export const oweWholeRead = (query: ReadKey): void => noteWholeRead(query, Number.NEGATIVE_INFINITY);

export const isWholeReadDue = (query: ReadKey, now: number, interval: number = WHOLE_READ_INTERVAL_MS): boolean =>
  now - (wholeReadOf(query) ?? Number.NEGATIVE_INFINITY) >= interval;

/** Relire en entier : un tirer-pour-rafraîchir, ou une ligne NOMMÉE à corriger, qui peut vivre à n'importe quelle page. */
export function rereadWhole(queryClient: QueryClient, filters: QueryFilters): Promise<void> {
  queryClient.getQueryCache().findAll(filters).forEach(oweWholeRead);
  return queryClient.invalidateQueries(filters);
}
