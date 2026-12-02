import { useEffect, useRef, useState } from 'react';

import { loadSendSheetCatalog, translateSendSheet } from '@/lib/i18n-send-sheet-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { SendQueue } from '@/lib/send/send-queue';
import { sendQueue } from '@/lib/send/send-queue-instance';
import { sendToastOf, type SendToast } from '@/lib/send/send-toast';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';
import { href, navigate } from '@/routes/route-table';

import { BUTTON } from './ui-chrome';

export { startSendQueue } from '@/lib/send/send-queue-instance';
export { startOutboxDurability } from '@/lib/send/outbox-durability-instance';

/**
 * LE TOAST D'APRÈS L'ENVOI (D5, #10949) — « Envoyé à Ana · Ouvrir », AUCUNE
 * navigation imposée. Il vit hors de la feuille : un envoi parti feuille
 * fermée, ou repris au lancement suivant, se dit aussi. Un envoi ne se dit
 * qu'une fois.
 */
export const SEND_TOAST_MS = 4000;

export function SendToastHost({ queue = sendQueue }: { readonly queue?: SendQueue }) {
  const [toast, setToast] = useState<SendToast | null>(null);
  const told = useRef(new Set<string>());

  useEffect(() => {
    const check = (): void => {
      queue.jobs().forEach((queued) => {
        const next = sendToastOf(queued);
        if (next === null) return;
        const said = `${queued.id}:${next.kind === 'failed' ? 'failed' : 'sent'}`;
        if (told.current.has(said)) return;
        told.current.add(said);
        void loadSendSheetCatalog(currentInterfaceLanguage()).then(() => setToast(next), () => undefined);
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

  /* TENU, IL RESTE (#21151) : survolé, ou un de ses boutons sous le focus, le toast ne part pas ; lâché, ses 4 s
     repartent de zéro. Fermé, il ne retient plus rien : le suivant repart à l'heure. */
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (toast === null) setHeld(false);
  }, [toast]);

  useEffect(() => {
    if (toast === null || held) return;
    const timer = setTimeout(() => setToast(null), SEND_TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast, held]);

  const shown = useLayerPresence(toast);
  /* La région d'annonce existe AVANT son premier message : née avec son texte, elle ne s'annoncerait pas. */
  return (
    <div role="status" aria-live="polite">
      {shown.value === null ? null : (
        <SendToastCard said={shown.value} leaving={shown.leaving} queue={queue} dismiss={() => setToast(null)} hold={setHeld} />
      )}
    </div>
  );
}

function SendToastCard({
  said,
  leaving,
  queue,
  dismiss,
  hold,
}: {
  readonly said: SendToast;
  readonly leaving: boolean;
  readonly queue: SendQueue;
  readonly dismiss: () => void;
  readonly hold: (held: boolean) => void;
}) {
  const language = currentInterfaceLanguage();
  const text =
    said.kind === 'one'
      ? translateSendSheet(language, 'sendSheet.toast.sent', { name: said.name })
      : said.kind === 'failed'
        ? translateSendSheet(language, 'sendSheet.toast.failed')
        : translateSendSheet(language, 'sendSheet.toast.sentMany', { count: String(said.count) });
  return (
    <div
      data-send-toast={said.kind}
      className="send-toast fixed inset-x-4 bottom-6 z-50 mx-auto flex max-w-md items-center gap-3 rounded-card px-4 py-3 shadow-lg"
      {...layerMotion(leaving, { backgroundColor: 'var(--color-ios-ink)', color: 'var(--color-ios-card)' })}
      onMouseEnter={() => hold(true)}
      onMouseLeave={() => hold(false)}
      onFocus={() => hold(true)}
      onBlur={() => hold(false)}
    >
      <span className="min-w-0 flex-1 truncate text-body font-medium">{text}</span>
      {said.kind === 'one' ? (
        <button
          type="button"
          data-send-toast-open=""
          onClick={() => {
            dismiss();
            navigate(href('thread', { conversation: said.conversationId }));
          }}
          className={`${BUTTON.secondary} shrink-0`}
        >
          {translateSendSheet(language, 'sendSheet.toast.open')}
        </button>
      ) : null}
      {said.kind === 'failed' && said.retryable ? (
        <button
          type="button"
          data-send-toast-retry=""
          onClick={() => {
            dismiss();
            void queue.flush();
          }}
          className={`${BUTTON.secondary} shrink-0`}
        >
          {translateSendSheet(language, 'sendSheet.state.retry')}
        </button>
      ) : null}
    </div>
  );
}
