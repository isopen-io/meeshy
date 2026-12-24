import { useCallback, useEffect, useRef } from 'react';

import type { PendingAttachment } from '@/lib/send/attachments';

/** Ce qui doit se régler avant que ces pièces partent ; `null` : l'envoi part tout de suite. */
export type BeforeSend = (attachments: readonly PendingAttachment[]) => Promise<void> | null;

/**
 * L'ENVOI RETENU (#16352) — ce qui précède un envoi se règle AVANT que le
 * composeur se vide : tant que la question est ouverte, le texte et les pièces
 * restent au plateau et dans le brouillon de l'appareil. Une page qui meurt
 * pendant l'attente rend donc le vocal au rechargement, au lieu de le perdre.
 *
 * - **UN envoi retenu à la fois** : un second appui pendant l'attente ne part
 *   pas en double ;
 * - **ce qui part est le brouillon à l'instant où l'attente se règle**, pièces
 *   ajoutées ou retirées entre-temps comprises ;
 * - **l'attente ne retient jamais l'envoi** : son échec le libère aussi ;
 * - **le fil quitté pendant l'attente** envoie quand même (`left`), à l'hôte
 *   d'effacer le brouillon que le composeur démonté ne peut plus vider.
 */
export function useHeldSend(params: {
  readonly before: BeforeSend | undefined;
  readonly hold: (attachments: readonly PendingAttachment[]) => void;
  readonly release: (textScaleStep: number, left: boolean) => void;
}): (attachments: readonly PendingAttachment[], textScaleStep: number) => boolean {
  const latest = useRef(params);
  latest.current = params;
  const holding = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return useCallback((attachments, textScaleStep) => {
    if (holding.current) return true;
    const waiting = latest.current.before?.(attachments) ?? null;
    if (waiting === null) return false;
    holding.current = true;
    latest.current.hold(attachments);
    const go = () => {
      holding.current = false;
      latest.current.release(textScaleStep, !mounted.current);
    };
    void waiting.then(go, go);
    return true;
  }, []);
}
