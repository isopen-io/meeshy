import { useCallback, useLayoutEffect, useRef } from 'react';

import GlobalSearchScreen, { searchTabOf, type SearchPlace } from '@/components/global-search-screen';
import { GLOBAL_SEARCH_PARAM, GLOBAL_SEARCH_TAB_PARAM } from '@/components/list-search-mounts';
import { hasNavigatedInApp, useSearch } from '@/lib/router';

/**
 * **LA RECHERCHE GÉNÉRALE DANS L'HISTORIQUE** (#18334) — chargée avec l'écran, jamais avec la liste.
 *
 * L'adresse porte l'ouverture, la requête et l'onglet : ce que l'écran tient s'y écrit EN PLACE, pour qu'un retour
 * depuis un résultat retrouve la recherche telle qu'elle a été quittée, sans qu'une frappe empile une entrée.
 *
 * Ouverte à froid par un lien, aucune entrée ne la précède : le retour matériel quitterait l'application. La liste
 * se glisse alors dessous, et tous les chemins de fermeture reviennent à elle. Un rechargement garde l'historique
 * qu'il avait : rien ne s'y ajoute.
 */

const closedAddress = (): string => {
  const params = new URLSearchParams(window.location.search);
  params.delete(GLOBAL_SEARCH_PARAM);
  params.delete(GLOBAL_SEARCH_TAB_PARAM);
  const chain = params.toString();
  return `${window.location.pathname}${chain === '' ? '' : `?${chain}`}`;
};

const keepsItsHistory = (): boolean => {
  const [entry] = performance.getEntriesByType('navigation');
  return entry !== undefined && 'type' in entry && (entry.type === 'reload' || entry.type === 'back_forward');
};

export default function GlobalSearchCover({
  query,
  leaving,
  hasNavigated = hasNavigatedInApp,
}: {
  readonly query: string;
  readonly leaving: boolean;
  /** Une entrée de l'application précède-t-elle celle-ci ? */
  readonly hasNavigated?: () => boolean;
}) {
  const [params, setParams] = useSearch();
  const listBeneath = useRef(false);

  useLayoutEffect(() => {
    if (listBeneath.current || hasNavigated() || keepsItsHistory()) return;
    const open = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, '', closedAddress());
    window.history.pushState(null, '', open);
    listBeneath.current = true;
  }, []);

  const close = () => {
    if (listBeneath.current || hasNavigated()) {
      window.history.back();
      return;
    }
    const next = new URLSearchParams(window.location.search);
    next.delete(GLOBAL_SEARCH_PARAM);
    next.delete(GLOBAL_SEARCH_TAB_PARAM);
    setParams(next, true);
  };

  const keepPlace = useCallback(
    ({ query: typed, tab }: SearchPlace) => {
      const next = new URLSearchParams(window.location.search);
      if (!next.has(GLOBAL_SEARCH_PARAM)) return;
      if (next.get(GLOBAL_SEARCH_PARAM) === typed && searchTabOf(next.get(GLOBAL_SEARCH_TAB_PARAM)) === tab) return;
      next.set(GLOBAL_SEARCH_PARAM, typed);
      next.set(GLOBAL_SEARCH_TAB_PARAM, tab);
      setParams(next, true);
    },
    [setParams],
  );

  return <GlobalSearchScreen initialQuery={query} initialTab={params.get(GLOBAL_SEARCH_TAB_PARAM)} onClose={close} onPlace={keepPlace} leaving={leaving} />;
}
