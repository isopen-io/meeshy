import { useCallback, useEffect, useRef, useState } from 'react';

import { ephemeralBurnDurationMs } from '@meeshy/shared/utils/ephemeral-burn-duration';

import { prefersReducedMotion } from './reduced-motion';

export { DESTRUCTION_MS, destructionPhaseOf, type DestructionPhase } from './living-messages';

/**
 * **LA DESTRUCTION SE VOIT** (#7468, travail 2) — précision du porteur,
 * 2026-09-22 : « sa destruction doit avoir un effet visuel si on est dans la
 * conversation au moment de la destruction ».
 *
 * Le lot #7454 coupait net : `deadlineReached` ⇒ la peau ne rendait plus rien.
 * Correct, et muet — le lecteur voyait un trou, jamais une disparition. Ce
 * module insère une PHASE entre les deux, et le fait de trois côtés :
 * la loi pure (`living-messages.ts`), l'annonce que le socket peut faire depuis hors de
 * l'arbre React, et le crochet qui tient la minuterie de retrait.
 */

/**
 * Ce que dure VRAIMENT la combustion à l'écran : la combustion pleine, ou le
 * fondu de « Réduire les animations ». Les minuteries de retrait la lisent,
 * sans quoi une rangée fondue resterait vide jusqu'à la fin de la fenêtre pleine.
 */
export function destructionWindowMs(reduceMotion: boolean = prefersReducedMotion()): number {
  return ephemeralBurnDurationMs(reduceMotion);
}

/**
 * L'ANNONCE, POUR CE QUI VIT HORS DE L'ARBRE — `applyMessageExpired`
 * (`lib/api/realtime-ephemeral.ts`) tourne dans un gestionnaire de socket, sans
 * aucun ancêtre React. Sans ce canal, il ne pourrait que retirer la ligne du
 * cache, et la rangée disparaîtrait d'une image à l'autre : le défaut corrigé
 * par l'échéance locale reviendrait par la porte du temps réel.
 */
type DestructionListener = (messageId: string) => void;

const listeners = new Set<DestructionListener>();

export function announceDestruction(messageId: string): void {
  for (const listener of [...listeners]) listener(messageId);
}

export function subscribeDestruction(listener: DestructionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export type EphemeralDestruction = {
  /** Les rangées dont la destruction est ANNONCÉE — elles se peignent encore, en brûlant. */
  readonly destroyingIds: ReadonlySet<string>;
  /** Les rangées retirées pour de bon — plus rien ne se peint. */
  readonly expiredIds: ReadonlySet<string>;
  /** L'échéance vient d'être atteinte sous les yeux du lecteur (chrome de protection). */
  readonly noteExpired: (messageId: string) => void;
};

/**
 * LE CROCHET DE L'ÉCRAN — il tient les DEUX ensembles et la minuterie qui fait
 * passer de l'un à l'autre.
 *
 * `noteExpired` ne fait pas qu'enregistrer : il provoque le rendu qui MONTRE
 * la combustion. La loi ci-dessus saurait répondre « en destruction » sans
 * lui, mais personne ne repeindrait à cet instant — un fil au repos resterait
 * figé sur une rangée déjà échue jusqu'au prochain événement.
 *
 * L'inscription au canal d'annonce se fait ici, une fois par écran, et se
 * défait au démontage avec les minuteries : une conversation quittée pendant
 * une combustion ne laisse rien derrière elle.
 */
export function useEphemeralDestruction(): EphemeralDestruction {
  const [destroyingIds, setDestroyingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [expiredIds, setExpiredIds] = useState<ReadonlySet<string>>(() => new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const noteExpired = useCallback((messageId: string) => {
    if (timers.current.has(messageId)) return;
    setDestroyingIds((current) => (current.has(messageId) ? current : new Set(current).add(messageId)));
    timers.current.set(
      messageId,
      setTimeout(() => {
        timers.current.delete(messageId);
        setExpiredIds((current) => (current.has(messageId) ? current : new Set(current).add(messageId)));
        setDestroyingIds((current) => {
          if (!current.has(messageId)) return current;
          const next = new Set(current);
          next.delete(messageId);
          return next;
        });
      }, destructionWindowMs()),
    );
  }, []);

  useEffect(() => subscribeDestruction(noteExpired), [noteExpired]);

  useEffect(() => {
    const held = timers.current;
    return () => {
      for (const timer of held.values()) clearTimeout(timer);
      held.clear();
    };
  }, []);

  return { destroyingIds, expiredIds, noteExpired };
}
