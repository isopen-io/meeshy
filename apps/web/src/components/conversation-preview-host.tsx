import { lazy, Suspense, useRef } from 'react';
import { useStore } from 'zustand/react';

import { ThreadSkeleton } from '@/components/thread-states';
import { closeConversationPreview, conversationPreviewStore } from '@/lib/notifications/conversation-preview';
import { useCloseOnNavigation } from '@/lib/router';
import { SHEET_MOTION_MS, useLayerPresence, type LayerPresence } from '@/lib/view/dialog-exit';

import { loadThreadScreen } from './conversation-preview-chunks';
import { ConversationPreviewSheet } from './conversation-preview-sheet';

/**
 * **L'HÔTE DE L'APERÇU DE CONVERSATION** (#8821) — monté par la coquille tant
 * qu'une conversation est ouverte en aperçu (`conversationPreviewStore`), comme
 * iOS présente la sienne depuis la racine.
 *
 * Il pose LE fil (`routes/thread.tsx`, `preview`) : une seule source pour
 * l'en-tête, la liste, le défilement et le composeur — aucune jumelle qui
 * divergerait. Le fil lit son cache d'abord (`useThreadData`) : une
 * conversation déjà ouverte s'affiche sans squelette.
 *
 * Il se referme quand l'adresse change — « Ouvrir la conversation » mène au
 * fil complet, et l'aperçu laissé ouvert le recouvrirait (même règle que
 * `profile-peek-host.tsx`, en effet de MISE EN PAGE pour ne pas survivre une
 * image).
 */
const LazyThreadScreen = lazy(loadThreadScreen);

/**
 * La conversation montrée, TENUE le temps que sa feuille redescende (#18324). Une navigation, elle, la retire tout de
 * suite : deux fils montés ensemble se disputeraient l'écran.
 */
export function useHeldConversationPreview(): LayerPresence<string> {
  const conversationId = useStore(conversationPreviewStore, (state) => state.conversationId);
  const navigated = useRef(false);
  if (conversationId !== null) navigated.current = false;
  useCloseOnNavigation(() => {
    navigated.current = true;
    closeConversationPreview();
  });
  return useLayerPresence(conversationId, navigated.current ? 0 : SHEET_MOTION_MS);
}

export function ConversationPreviewHost() {
  const { value: conversationId, leaving } = useHeldConversationPreview();

  if (conversationId === null) return null;
  return (
    <ConversationPreviewSheet key={conversationId} conversationId={conversationId} leaving={leaving} onClose={closeConversationPreview}>
      <Suspense fallback={<ThreadSkeleton preview />}>
        <LazyThreadScreen preview={{ conversationId }} />
      </Suspense>
    </ConversationPreviewSheet>
  );
}
