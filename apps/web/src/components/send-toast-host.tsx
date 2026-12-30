import { useEffect, useRef } from 'react';

import { loadSendSheetCatalog, translateSendSheet } from '@/lib/i18n-send-sheet-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { SendQueue } from '@/lib/send/send-queue';
import { sendQueue } from '@/lib/send/send-queue-instance';
import { sendToastOf, type SendToast } from '@/lib/send/send-toast';
import { showFeedbackPill, type FeedbackPill } from '@/lib/view/feedback-pill';
import { href, navigate } from '@/routes/route-table';

import { FeedbackPillHost } from './feedback-pill-host';
import { SendProgressTray } from './send-progress-tray';

export { startSendQueue } from '@/lib/send/send-queue-instance';
export { startOutboxDurability } from '@/lib/send/outbox-durability-instance';

const pillOf = (id: string, toast: SendToast, queue: SendQueue): FeedbackPill => {
  const language = currentInterfaceLanguage();
  if (toast.kind === 'failed') {
    return {
      id,
      kind: 'error',
      message: translateSendSheet(language, 'sendSheet.toast.failed'),
      ...(toast.retryable ? { action: { label: translateSendSheet(language, 'sendSheet.state.retry'), run: () => void queue.flush() } } : {}),
    };
  }
  if (toast.kind === 'many') return { id, kind: 'success', message: translateSendSheet(language, 'sendSheet.toast.sentMany', { count: String(toast.count) }) };
  return {
    id,
    kind: 'success',
    message: translateSendSheet(language, 'sendSheet.toast.sent', { name: toast.name }),
    action: { label: translateSendSheet(language, 'sendSheet.toast.open'), run: () => navigate(href('thread', { conversation: toast.conversationId })) },
  };
};

/**
 * CE QUE DIT UN ENVOI HORS DE SA FEUILLE — en cours, son avancement (`send-progress-tray.tsx`, #26814) ;
 * TERMINÉ (D5, #10949), « Envoyé à Ana · Ouvrir », AUCUNE navigation imposée, par la
 * pilule des retours (#26117), dont ce chunk, chargé après la première peinture, porte aussi l'hôte. Il vit
 * hors de la feuille : un envoi parti feuille fermée, ou repris au lancement suivant, se dit aussi. Un envoi
 * ne se dit qu'une fois.
 */
export function SendToastHost({ queue = sendQueue }: { readonly queue?: SendQueue }) {
  const told = useRef(new Set<string>());

  useEffect(() => {
    const check = (): void => {
      queue.jobs().forEach((queued) => {
        const next = sendToastOf(queued);
        if (next === null) return;
        const said = `${queued.id}:${next.kind === 'failed' ? 'failed' : 'sent'}`;
        if (told.current.has(said)) return;
        told.current.add(said);
        void loadSendSheetCatalog(currentInterfaceLanguage()).then(() => showFeedbackPill(pillOf(said, next, queue)), () => undefined);
      });
    };
    const unsubscribers = new Map<string, () => void>();
    const follow = (): void => {
      queue.jobs().forEach((queued) => {
        if (!unsubscribers.has(queued.id)) unsubscribers.set(queued.id, queued.run.subscribe(check));
      });
      check();
    };
    const stop = queue.subscribe(follow);
    follow();
    return () => {
      stop();
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [queue]);

  return (
    <>
      <SendProgressTray queue={queue} />
      <FeedbackPillHost />
    </>
  );
}
