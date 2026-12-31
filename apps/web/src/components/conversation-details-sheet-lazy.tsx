import { lazy, Suspense, type ComponentProps } from 'react';

import { loadConversationManageCatalog } from '@/lib/i18n-conversation-manage-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

/**
 * LA FEUILLE DE DÉTAILS, À LA DEMANDE (#7829) — même discipline que les
 * feuilles de commentaires et de vues (`publication-comments-sheet-lazy.tsx`) :
 * le fil ne paie ni la feuille, ni son port de membres, ni la chaîne des liens
 * de partage tant qu'on ne touche pas le titre.
 *
 * SES MOTS ARRIVENT AVEC ELLE (#17909) : la barre d'onglets se dessine une seule
 * fois, complète. Un catalogue qui n'arrive pas ne retient pas la fiche.
 */
const LazyConversationDetailsSheet = lazy(() =>
  Promise.all([
    import('@/components/conversation-details-sheet'),
    loadConversationManageCatalog(currentInterfaceLanguage()).catch(() => undefined),
  ]).then(([m]) => ({ default: m.ConversationDetailsSheet })),
);

type Props = ComponentProps<typeof LazyConversationDetailsSheet>;

export function ConversationDetailsPortal({ open, ...props }: Props & { readonly open: boolean }) {
  return open ? (
    <Suspense fallback={null}>
      <LazyConversationDetailsSheet {...props} />
    </Suspense>
  ) : null;
}
