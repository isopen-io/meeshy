import type { ApiFailure, ApiResult, HttpRequest, HttpTransport } from './http';

/**
 * **PLUSIEURS LECTURES UNITAIRES, UNE RÉPONSE** (#26644, #26646) — la passerelle sert en un `GET` ce que des écrans lisent
 * par une route chacun ; chaque bloc de sa réponse EST la donnée de la route unitaire. Ce module ne connaît ni les
 * domaines ni leurs décodeurs : il remplace le TRANSPORT de ces lectures, et chaque lecteur garde sa route, son
 * décodeur et sa clé de cache.
 *
 * - **Un bloc absent n'est pas « rien »** : refusé ou en panne, sa route unitaire est relue.
 * - **Une passerelle plus ancienne** refuse l'adresse (4xx hors 401 et 429) ou répond sans blocs : les routes unitaires
 *   servent, et l'agrégat n'est plus tenté jusqu'à la fin de l'onglet. Quand l'adresse sert AUSSI autre chose que ses
 *   blocs ({@link AggregateOptions.isGrouped}), ce qu'elle a servi sans eux reste servi, et un refus n'y parle que de
 *   cette lecture : l'agrégat sera retenté.
 * - **Une panne n'est pas une ancienne passerelle** : l'erreur va aux lecteurs, l'agrégat sera retenté. Ce qu'un appelant
 *   déclare vital ({@link AggregateOptions.insists}) retente alors sa propre route.
 */

export type Block = ApiResult<unknown>;
export type AggregatedAsk = { readonly name: string; readonly path: string; readonly resolve: (block: Block) => void };

export type AggregateOptions = {
  readonly transport: HttpTransport;
  readonly aggregatePath: (names: readonly string[], asked: readonly AggregatedAsk[]) => string;
  /** La carte des blocs dans `data`, ou `null` si la réponse n'en porte pas. */
  readonly blocksOf: (data: unknown) => unknown;
  /** Pour une adresse plus ancienne que ses blocs. Faux : la passerelle y a répondu, sans grouper. */
  readonly isGrouped?: (data: unknown) => boolean;
  readonly insists?: (name: string, failure: ApiFailure) => boolean;
};

export const recordOf = (raw: unknown): Readonly<Record<string, unknown>> | null =>
  typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Readonly<Record<string, unknown>>) : null;

const UNREADABLE: ApiFailure = { ok: false, status: 0, error: 'Lecture impossible' };

const isUnknownRoute = (status: number): boolean => status >= 400 && status < 500 && status !== 401 && status !== 429;

export function createAggregateServer({ transport, aggregatePath, blocksOf, isGrouped, insists = () => false }: AggregateOptions) {
  let unsupported = false;

  const serveEach = (asked: readonly AggregatedAsk[]): void =>
    asked.forEach(({ path, resolve }) => {
      void transport.request<unknown>({ method: 'GET', path }).then(resolve, () => resolve(UNREADABLE));
    });

  return async (asked: readonly AggregatedAsk[]): Promise<void> => {
    const names = [...new Set(asked.map(({ name }) => name))].sort();
    if (names.length < 2 || unsupported) return serveEach(asked);
    const answer = await transport.request<unknown>({ method: 'GET', path: aggregatePath(names, asked) }).catch(() => UNREADABLE);
    const blocks = answer.ok ? recordOf(blocksOf(answer.data)) : null;
    if (answer.ok && blocks !== null) {
      if (isGrouped?.(answer.data) === false) unsupported = true;
      const isServed = ({ name }: AggregatedAsk): boolean => Object.hasOwn(blocks, name);
      asked.filter(isServed).forEach(({ name, resolve }) => resolve({ ok: true, data: blocks[name] }));
      return serveEach(asked.filter((one) => !isServed(one)));
    }
    if (answer.ok || isUnknownRoute(answer.status)) {
      if (answer.ok || isGrouped === undefined) unsupported = true;
      return serveEach(asked);
    }
    asked.filter(({ name }) => !insists(name, answer)).forEach(({ resolve }) => resolve(answer));
    return serveEach(asked.filter(({ name }) => insists(name, answer)));
  };
}

/**
 * Le transport des lecteurs : une lecture que `read` prend en charge passe par lui, tout le reste traverse. Une écriture
 * terminée, acceptée ou non, se dit à `wrote` : ce qui avait été lu avant elle ne vaut plus.
 */
export function rerouted(transport: HttpTransport, read: (path: string) => Promise<Block> | null, wrote: (path: string) => void = () => undefined): HttpTransport {
  const request = <T>(asked: HttpRequest): Promise<ApiResult<T>> => {
    if (asked.method !== 'GET') return transport.request<T>(asked).finally(() => wrote(asked.path));
    return (read(asked.path) as Promise<ApiResult<T>> | null) ?? transport.request<T>(asked);
  };
  return Object.assign((asked: Parameters<HttpTransport>[0]) => transport(asked), { request, ...(transport.identity === undefined ? {} : { identity: transport.identity }) });
}
