/**
 * Le compte d'une liste paginée par curseur, lu en la PARCOURANT — la même
 * lecture que la liste, donc le même compte (#19398). Quand les verdicts d'une
 * ligne se tranchent en mémoire (favoris de message), aucune requête de
 * comptage ne peut les répliquer sans les réécrire : la source unique est la
 * liste elle-même.
 *
 * Plafonné : au-delà de `MAX_PAGES` pages le compte est un plancher, jamais
 * une boucle sans fin sur un compte hors normes.
 */
export const COUNT_PAGE_SIZE = 50;
export const COUNT_MAX_PAGES = 100;

type CountedPage = { readonly size: number; readonly nextCursor: string | null; readonly hasMore: boolean };

export async function countPagedList(readPage: (cursor: string | undefined) => Promise<CountedPage | null>): Promise<number> {
  const walk = async (cursor: string | undefined, sum: number, pages: number): Promise<number> => {
    const page = await readPage(cursor);
    if (page === null) return sum;
    const total = sum + page.size;
    return page.hasMore && page.nextCursor !== null && pages + 1 < COUNT_MAX_PAGES ? walk(page.nextCursor, total, pages + 1) : total;
  };
  return walk(undefined, 0, 0);
}
