import { useCallback, useEffect, useRef } from 'react';

import type { PendingAttachment } from '@/lib/send/attachments';

export type BeforeSend = {
  /** Un vocal se prépare : lire d'avance ce qu'il faudra pour décider sans attendre. */
  readonly warm: () => void;
  /** La question à régler avant que ces pièces partent ; `null` : l'envoi part tout de suite. */
  readonly settle: (attachments: readonly PendingAttachment[]) => Promise<void> | null;
};

/** Les pièces reçues pendant l'attente rejoignent celles du plateau, chacune une fois. */
const gathered = (kept: readonly PendingAttachment[], sent: readonly PendingAttachment[]): readonly PendingAttachment[] => [
  ...kept,
  ...sent.filter((piece) => !kept.some((one) => one.localId === piece.localId)),
];

/**
 * L'ENVOI RETENU (#16352) — une question se règle AVANT que le composeur se
 * vide : tant qu'elle est ouverte, le texte et les pièces restent au plateau
 * et dans le brouillon de l'appareil.
 *
 * - **UN envoi retenu à la fois** : un second appui ne part pas en double, et
 *   le vocal qu'il apporte rejoint le plateau au lieu de se perdre ;
 * - **ce qui part est le plateau à l'instant où la question se règle** ;
 * - **une question en panne libère l'envoi** ;
 * - **composeur quitté, ou repris par un autre lecteur (`binding`)** : rien ne
 *   part d'ici, le brouillon garde tout. Envoyer depuis un écran démonté
 *   laisserait une seconde copie au composeur suivant ;
 * - **ce que le brouillon refuse de garder ne se retient pas** (`kept`) : une
 *   vue unique ou un flou retenus seraient perdus en quittant l'écran.
 */
export function useHeldSend(params: {
  readonly before: BeforeSend | undefined;
  /** (lecteur, conversation) du brouillon. */
  readonly binding: string | undefined;
  /** `false` : cette composition n'entre pas au brouillon. */
  readonly kept: boolean;
  readonly pending: () => readonly PendingAttachment[];
  readonly hold: (attachments: readonly PendingAttachment[]) => void;
  readonly release: (textScaleStep: number) => void;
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

  return useCallback((attachments: readonly PendingAttachment[], textScaleStep: number) => {
    const { before, binding, kept, pending, hold } = latest.current;
    if (holding.current) {
      hold(gathered(pending(), attachments));
      return true;
    }
    const question = kept ? (before?.settle(attachments) ?? null) : null;
    if (question === null) return false;
    holding.current = true;
    hold(attachments);
    const go = () => {
      holding.current = false;
      if (mounted.current && latest.current.binding === binding) latest.current.release(textScaleStep);
    };
    void question.then(go, go);
    return true;
  }, []);
}
