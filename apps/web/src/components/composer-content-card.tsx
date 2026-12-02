import { useDeferredValue, useMemo } from 'react';

import { contentLinksIn } from '@/lib/links/content-link';

import { ContentLinkCards } from './content-link-cards';

/**
 * **LA CARTE DYNAMIQUE DU COMPOSER** (#21307, parapluie #21305, directive
 * porteur du 2026-12-02) — dès qu'un lien vers une publication, un réel, une
 * story ou une humeur est tapé ou collé, sa carte paraît au-dessus du champ :
 * ce que le destinataire verra. Rien n'est réécrit : le texte envoyé garde
 * l'adresse, la carte la représente à la lecture. Lue sur la valeur DIFFÉRÉE
 * du champ : la frappe ne paie jamais la recherche des liens.
 */
export function ComposerContentCard({ text, excludePostId }: { readonly text: string; readonly excludePostId?: string }) {
  const deferred = useDeferredValue(text);
  const candidates = useMemo(
    () => contentLinksIn(deferred, excludePostId === undefined ? {} : { excludePostId }),
    [deferred, excludePostId],
  );
  if (candidates.length === 0) return null;
  return (
    <div data-composer-content-card className="px-3 pb-2">
      <ContentLinkCards candidates={candidates} {...(excludePostId === undefined ? {} : { excludePostId })} />
    </div>
  );
}
