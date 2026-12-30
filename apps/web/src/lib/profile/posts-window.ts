/**
 * **LES PUBLICATIONS PAR SIX** (#20539) — ce que le listing peint, et ce que l'approche du bout déclenche. Le premier
 * rendu ne paie que six cartes ; la suite se découvre au défilement, et la page suivante part quand il reste moins d'un
 * lot tenu, donc avant le bas.
 */
export const POSTS_BATCH = 6;

export type PostsAdvance = { readonly shown: number; readonly fetches: boolean };

export function advancePosts({ shown, held, hasNextPage, canFetch }: { readonly shown: number; readonly held: number; readonly hasNextPage: boolean; readonly canFetch: boolean }): PostsAdvance {
  const hidden = Math.max(held - shown, 0);
  return { shown: Math.min(shown, Math.max(held, POSTS_BATCH)) + POSTS_BATCH, fetches: hasNextPage && canFetch && hidden < 2 * POSTS_BATCH };
}
