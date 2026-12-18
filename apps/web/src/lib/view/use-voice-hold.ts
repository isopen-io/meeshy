import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

import { voiceSlideCancels } from '@/lib/send/composer-voice-band';

/**
 * MAINTENIR, GLISSER, RELÂCHER LE MICRO (#24424, § I1, I2) — jumelle de `ComposerRecordingHoldArea` (iOS).
 *
 * Le micro quitte le champ dès que la prise commence (la loi de la ligne le retire) : le doigt, lui, reste posé. Le
 * geste se suit donc sur la FENÊTRE, jamais sur le bouton, et finit au relâcher, à l'annulation du navigateur ou au
 * glissé hors de portée — une seule fois. La décision (envoyer, mains libres, annuler) appartient à l'appelant, qui
 * lit la loi pure `voiceRelease`.
 *
 * Un clic sans pointeur (Entrée, Espace, lecteur d'écran) démarre une prise mains libres : le geste caché n'est jamais
 * le seul chemin (J1).
 */
export type VoiceHoldRelease = { readonly heldMs: number; readonly movedPx: number; readonly interrupted: boolean };

export function useVoiceHold(params: {
  readonly start: () => void;
  readonly release: (outcome: VoiceHoldRelease) => void;
  readonly now?: () => number;
}): {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onClick: () => void;
} {
  const latest = useRef(params);
  latest.current = params;
  const pointerStarted = useRef(false);
  const detach = useRef<(() => void) | null>(null);
  useEffect(() => () => detach.current?.(), []);

  return {
    onPointerDown: (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      pointerStarted.current = true;
      const clock = latest.current.now ?? (() => performance.now());
      const from = { x: event.clientX, y: event.clientY, at: clock() };
      let moved = 0;
      const finish = (interrupted: boolean) => {
        detach.current?.();
        latest.current.release({ heldMs: clock() - from.at, movedPx: moved, interrupted });
      };
      const onMove = (move: PointerEvent) => {
        moved = Math.hypot(move.clientX - from.x, move.clientY - from.y);
        if (voiceSlideCancels(moved)) finish(false);
      };
      const onUp = () => finish(false);
      const onCancel = () => finish(true);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      detach.current = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        detach.current = null;
      };
      latest.current.start();
    },
    onClick: () => {
      if (pointerStarted.current) {
        pointerStarted.current = false;
        return;
      }
      latest.current.start();
      latest.current.release({ heldMs: 0, movedPx: 0, interrupted: false });
    },
  };
}
