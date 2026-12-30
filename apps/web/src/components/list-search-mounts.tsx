import { lazy, Suspense } from 'react';

import type { InterfaceLanguage } from '@/lib/interface-language';
import { useSearch } from '@/lib/router';
import { useLayerPresence } from '@/lib/view/dialog-exit';

/**
 * **LES DEUX PORTES DE LA RECHERCHE GÉNÉRALE DANS LA LISTE** (#14619, #14620) —
 * statiques et minuscules : le code qu'elles ouvrent (la section « Messages »,
 * l'écran de recherche) ne se télécharge qu'au premier besoin, jamais avec la
 * liste, dont le chunk est à son plafond de poids (`budgets.json`).
 *
 * La section ne se monte qu'à partir de deux caractères ; la recherche générale
 * se présente PAR-DESSUS la liste tant que `?search=` est dans l'adresse, comme
 * `GlobalSearchView` sur iOS, et le retour la ferme : elle reste peinte, inerte,
 * le temps de glisser hors champ (`useLayerPresence`).
 */

export const GLOBAL_SEARCH_PARAM = 'search';
export const GLOBAL_SEARCH_TAB_PARAM = 'tab';

const ListMessageSearch = lazy(() => import('@/components/list-message-search').then((m) => ({ default: m.ListMessageSearch })));
const GlobalSearchCover = lazy(() => import('@/components/global-search-cover'));

const MESSAGE_SEARCH_MIN = 2;

export type MessageSearchReport = { readonly query: string; readonly shows: boolean };

/** La section « Messages » se montre-t-elle pour cette requête ? Tant qu'elle n'a rien dit pour ELLE, elle est réputée en cours. */
export const messagesSectionShows = (query: string, report: MessageSearchReport | null): boolean =>
  query.trim().length >= MESSAGE_SEARCH_MIN && (report?.query !== query || report.shows);

export function ListMessageSearchMount({
  language,
  query,
  onReport,
}: {
  readonly language: InterfaceLanguage;
  readonly query: string;
  readonly onReport: (report: MessageSearchReport) => void;
}) {
  if (query.trim().length < MESSAGE_SEARCH_MIN) return null;
  return (
    <Suspense fallback={null}>
      <ListMessageSearch language={language} query={query} onReport={onReport} />
    </Suspense>
  );
}

export function GlobalSearchOverlay() {
  const [params] = useSearch();
  const layer = useLayerPresence(params.get(GLOBAL_SEARCH_PARAM));
  if (layer.value === null) return null;
  return (
    <Suspense fallback={null}>
      <GlobalSearchCover query={layer.value} leaving={layer.leaving} />
    </Suspense>
  );
}
