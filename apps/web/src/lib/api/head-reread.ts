import type { InfiniteData, Query, QueryClient } from '@tanstack/react-query';

import { unwrap } from './client';
import type { FeedPage, FeedPost } from './feed-pages';
import type { ApiResult } from './http';
import { rereadsOnReturn, type ReturningQuery } from './return-rereads';
import { isWholeReadDue, noteWholeRead, oweWholeRead, wholeReadOf } from './whole-reads';

/**
 * **REVENIR SUR UNE LISTE NE RELIT QUE SA TÊTE** (#26655) — TanStack rejoue, l'une après l'autre, TOUTES les pages d'une
 * liste ouverte à chaque retour d'onglet, montage périmé ou rattrapage du temps réel. Ces listes sont servies par
 * fenêtres chronologiques (`createdAt`, puis `id`), l'ordre affiché ne variant qu'à l'intérieur d'une page : la première
 * page couvre donc TOUT ce qui est plus récent que sa ligne la plus ancienne. Une ligne gardée de cet intervalle qu'elle
 * ne porte plus a disparu ; ce qui est plus ancien garde sa place, avec les curseurs de sa lecture.
 *
 * Trois cas relisent autrement :
 *  - **au lancement**, une liste rendue par le stockage de l'appareil n'a jamais été relue ici : elle se montre, puis
 *    seule la tête neuve reste. Une publication retirée pendant l'absence ne survit pas plus bas ;
 *  - **aucune ligne commune** : plus d'une page de nouveautés est arrivée, garder la suite cacherait un trou ;
 *  - **passé un quart d'heure** (`whole-reads.ts`), la liste entière se relit. Le temps réel ne dit rien des auteurs qu'on ne suit pas :
 *    ce filet est la seule mise à jour de leurs cartes plus bas.
 *
 * Posé en `persister` : c'est l'emballage que TanStack prévoit autour de la lecture entière d'une liste paginée.
 */
type Row = { readonly id: string; readonly createdAt?: string | Date | null };
type Page = { readonly pagination: { readonly hasMore: boolean } };
type Pages<TPage> = InfiniteData<TPage, unknown>;
type Reading = { readonly signal?: AbortSignal; readonly client?: QueryClient };

export type RereadList<TPage extends Page, TRow extends Row> = {
  readonly readHead: (signal: AbortSignal | undefined, client: QueryClient | undefined) => Promise<TPage>;
  readonly rowsOf: (page: TPage) => readonly TRow[];
  readonly withRows: (page: TPage, rows: readonly TRow[]) => TPage;
  readonly now?: (() => number) | undefined;
};

const instantOf = ({ createdAt }: Row): number => {
  const at = createdAt instanceof Date ? createdAt.getTime() : Date.parse(createdAt ?? '');
  return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
};

const headAlone = <TPage>(head: TPage): Pages<TPage> => ({ pages: [head], pageParams: [undefined] });

/** Les pages gardées sous la tête relue ; `null` quand rien ne prouve qu'aucune ligne ne manque entre les deux. */
function underHead<TPage extends Page, TRow extends Row>(held: Pages<TPage>, head: TPage, { rowsOf, withRows }: RereadList<TPage, TRow>): Pages<TPage> | null {
  if (!head.pagination.hasMore) return headAlone(head);
  const served = rowsOf(head);
  const ids = new Set(served.map(({ id }) => id));
  if (!held.pages.some((page) => rowsOf(page).some(({ id }) => ids.has(id)))) return null;

  const oldest = Math.min(...served.map(instantOf));
  const stays = (row: TRow): boolean => !ids.has(row.id) && instantOf(row) <= oldest;
  const [former, ...below] = held.pages;
  const kept = below
    .map((page, index) => ({
      page: withRows(page, [...(index === 0 && former !== undefined ? rowsOf(former) : []), ...rowsOf(page)].filter(stays)),
      param: held.pageParams[index + 1],
    }))
    .filter(({ page }) => rowsOf(page).length > 0);
  return { pages: [head, ...kept.map(({ page }) => page)], pageParams: [undefined, ...kept.map(({ param }) => param)] };
}

/** Le `persister` d'une liste chronologique ; `queryFn` reste la lecture d'UNE page. */
export function rereadsItsHead<TPage extends Page, TRow extends Row>(list: RereadList<TPage, TRow>) {
  const now = list.now ?? Date.now;

  const read = async (readAll: () => Promise<Pages<TPage>>, { signal, client }: Reading, query: Query): Promise<Pages<TPage>> => {
    const heldOf = () => query.state.data as Pages<TPage> | undefined;
    const unread = wholeReadOf(query) === undefined;
    if (query.state.fetchMeta?.fetchMore !== undefined) {
      /* Une suite chargée sous une liste jamais relue : le lecteur est dedans, elle se relira entière. */
      if (unread) oweWholeRead(query);
      return readAll();
    }
    const startedAt = now();
    const whole = async (): Promise<Pages<TPage>> => {
      const data = await readAll();
      noteWholeRead(query, startedAt);
      return data;
    };
    const bounded = (query.options as { readonly pages?: number }).pages !== undefined;
    if (bounded || (!unread && isWholeReadDue(query, startedAt)) || (heldOf()?.pages.length ?? 0) < 2) return whole();

    const head = await list.readHead(signal, client);
    const held = heldOf();
    if (unread || held === undefined) {
      noteWholeRead(query, startedAt);
      return headAlone(head);
    }
    return underHead(held, head, list) ?? whole();
  };

  /* TanStack type cet emballage par PAGE ; autour d'une liste paginée il en reçoit et en rend la liste entière
     (`infiniteQueryBehavior`), d'où ces deux assertions, ici et nulle part ailleurs. */
  return (readAll: unknown, context: Reading, query: Query): Promise<TPage> =>
    read(readAll as () => Promise<Pages<TPage>>, context, query) as unknown as Promise<TPage>;
}

/**
 * **UNE LISTE DONT LA TÊTE NE DIT RIEN DE LA SUITE** (#26655) — les enregistrées suivent la date d'ENREGISTREMENT, un
 * hashtag suit un rang : on ne peut pas n'en relire que la tête. Ouverte au-delà de sa première page, elle ne se relit
 * donc pas à un simple retour (onglet, réseau) ; une page seule suit la loi commune. Le montage périmé, une invalidation
 * (tirer-pour-rafraîchir, geste refusé) et le premier retour après un quart d'heure relisent tout.
 */
export function rereadsWholeSparingly<TPage>(now: () => number = Date.now) {
  const onReturn = (query: ReturningQuery & { readonly state: { readonly data: unknown } }): boolean => {
    const pages = (query.state.data as Pages<unknown> | undefined)?.pages.length ?? 0;
    return rereadsOnReturn(query) && (pages < 2 || query.state.isInvalidated || isWholeReadDue(query, now()));
  };
  /* L'instant se note à la LECTURE : `dataUpdatedAt` avance à chaque cœur posé sur une de ces cartes. */
  const persister = async (readAll: unknown, _context: unknown, query: Query): Promise<TPage> => {
    const startedAt = now();
    const data = await (readAll as () => Promise<TPage>)();
    if (query.state.fetchMeta?.fetchMore === undefined) noteWholeRead(query, startedAt);
    return data;
  };
  return { refetchOnWindowFocus: onReturn, refetchOnReconnect: onReturn, persister };
}

/** Les listes de publications : le fil, un profil, une communauté. */
export const rereadsPostsHead = (readHead: (signal: AbortSignal | undefined) => Promise<ApiResult<FeedPage>>, now?: () => number) =>
  rereadsItsHead<FeedPage, FeedPost>({
    readHead: async (signal) => unwrap(await readHead(signal)),
    rowsOf: ({ posts }) => posts,
    withRows: (page, posts) => ({ ...page, posts }),
    now,
  });
