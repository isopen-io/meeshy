import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { useStore } from 'zustand/react';

import { isPollCatalogLoaded, loadPollCatalog, translatePoll } from '@/lib/i18n-poll-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { pollComposeSourceStore } from '@/lib/polls/poll-compose-source';

import type { ComposerAttachmentPanelProps } from './composer-attachment-panel';

/**
 * LA TUILE « SONDAGE » ET SA FEUILLE (#12639) — le composeur les reçoit
 * d'ici, sans rien savoir de la conversation : la source est publiée par le
 * fil (`poll-compose-source.ts`). Pas de source (hors fil, bout en bout) ou
 * catalogue pas encore chargé ⇒ pas de tuile (loi 4). La feuille arrive à la
 * demande : ni le fil ni le tiroir n'en paient le poids.
 */
const LazyPollComposeSheet = lazy(() => import('./poll-compose-sheet').then((module) => ({ default: module.PollComposeSheet })));

export type PollComposer = {
  readonly tile: ComposerAttachmentPanelProps['poll'];
  readonly sheet: ReactNode;
};

export function usePollComposer(params: { readonly onOpen: () => void; readonly onSent?: () => void }): PollComposer {
  const conversationId = useStore(pollComposeSourceStore, (state) => state.conversationId);
  const language = currentInterfaceLanguage();
  const ready = isPollCatalogLoaded(language);
  const [open, setOpen] = useState(false);
  const [, setLoads] = useState(0);
  const close = useCallback(() => setOpen(false), []);
  const { onOpen } = params;

  useEffect(() => {
    if (conversationId === null || ready) return;
    void loadPollCatalog(language).then(
      () => setLoads((count) => count + 1),
      () => undefined,
    );
  }, [conversationId, ready, language]);

  if (conversationId === null || !ready) return { tile: undefined, sheet: null };
  return {
    tile: {
      label: translatePoll(language, 'poll.compose.tile'),
      action: translatePoll(language, 'poll.compose.tile.action'),
      onRequest: () => {
        onOpen();
        setOpen(true);
      },
    },
    sheet: open ? (
      <Suspense fallback={null}>
        <LazyPollComposeSheet conversationId={conversationId} language={language} onClose={close} onSent={params.onSent} />
      </Suspense>
    ) : null,
  };
}
