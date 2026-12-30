/**
 * LA SUITE D'UNE PAGE VIDE (#26907).
 *
 * Une recherche lit un nombre BORNÉ de messages par requête : arrêtée avant la
 * fin sans rien trouver, elle répond « rien, mais il en reste ». Afficher
 * « aucun résultat » mentirait. La suite se demande donc d'elle-même, tant que
 * rien ne vient ; une page courte, elle, s'affiche aussitôt. Même contrat et
 * même borne que `ConversationMessageSearchService.servedPage` (iOS).
 */
export const EMPTY_PAGES_FOLLOWED = 8;

export async function firstAnsweringPage<Page>(
  read: (cursor: string | null) => Promise<Page>,
  /** Où reprendre quand cette page est vide et qu'il en reste ; `null` : on s'arrête là. */
  cursorAfterEmpty: (page: Page) => string | null,
  { cursor = null, signal, left = EMPTY_PAGES_FOLLOWED }: { readonly cursor?: string | null; readonly signal?: AbortSignal | undefined; readonly left?: number } = {},
): Promise<Page> {
  const page = await read(cursor);
  const next = cursorAfterEmpty(page);
  if (next === null || left <= 1 || signal?.aborted === true) return page;
  return firstAnsweringPage(read, cursorAfterEmpty, { cursor: next, signal, left: left - 1 });
}
