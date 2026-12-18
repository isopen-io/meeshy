import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';

import { voiceSlideCancels } from '@/lib/send/composer-voice-band';

/**
 * MAINTENIR, GLISSER, RELÂCHER LE MICRO (#24424, § I1, I2) — jumelle de `ComposerRecordingHoldArea` (iOS).
 *
 * Le micro quitte le champ dès que la prise commence (la loi de la ligne le retire) : le doigt, lui, reste posé. Le
 * geste se suit donc sur la FENÊTRE, jamais sur le bouton, et finit au relâcher, à l'annulation du navigateur ou au
 * glissé hors de portée — une seule fois, et par le SEUL doigt qui l'a commencé (`pointerId`) : le lever ou le glissé
 * d'un second doigt (une paume, l'autre pouce) ne décide rien, comme `reduce-swipe.ts`. La décision (envoyer, mains libres, annuler) appartient à l'appelant, qui
 * lit la loi pure `voiceRelease`.
 *
 * Un clic sans pointeur (Entrée, Espace, lecteur d'écran) démarre une prise mains libres : le geste caché n'est jamais
 * le seul chemin (J1).
 */
export type VoiceHoldRelease = { readonly heldMs: number; readonly movedPx: number; readonly interrupted: boolean };

/**
 * Le clic que le navigateur adresse au micro juste après le relâcher appartient au geste qui vient de finir : il ne
 * relance rien. Il vise le MÊME bouton, dans cette fenêtre ; tout autre clic est un AUTRE geste (Entrée, Espace,
 * lecteur d'écran). Le micro quitte le champ dès que la prise commence : ce clic-là n'arrive le plus souvent jamais,
 * et un drapeau qui l'attendrait avalerait la prochaine activation au clavier, sur le micro qui revient.
 */
const VOICE_POINTER_CLICK_WINDOW_MS = 700;

type Gesture = { readonly target: EventTarget; readonly releasedAt: number | null };

export function useVoiceHold(params: {
  readonly start: () => void;
  readonly release: (outcome: VoiceHoldRelease) => void;
  readonly now?: () => number;
}): {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onClick: (event: ReactMouseEvent<HTMLElement>) => void;
} {
  const latest = useRef(params);
  latest.current = params;
  const gesture = useRef<Gesture | null>(null);
  const detach = useRef<(() => void) | null>(null);
  const clockOf = () => latest.current.now ?? (() => performance.now());
  useEffect(() => () => detach.current?.(), []);

  return {
    onPointerDown: (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const clock = clockOf();
      const target = event.currentTarget;
      const finger = event.pointerId;
      const ofTheFinger = (other: PointerEvent) => other.pointerId === finger;
      const from = { x: event.clientX, y: event.clientY, at: clock() };
      gesture.current = { target, releasedAt: null };
      let moved = 0;
      const finish = (interrupted: boolean) => {
        detach.current?.();
        const releasedAt = clock();
        gesture.current = { target, releasedAt };
        latest.current.release({ heldMs: releasedAt - from.at, movedPx: moved, interrupted });
      };
      const onMove = (move: PointerEvent) => {
        if (!ofTheFinger(move)) return;
        moved = Math.hypot(move.clientX - from.x, move.clientY - from.y);
        if (voiceSlideCancels(moved)) finish(false);
      };
      const onUp = (up: PointerEvent) => {
        if (ofTheFinger(up)) finish(false);
      };
      const onCancel = (cancel: PointerEvent) => {
        if (ofTheFinger(cancel)) finish(true);
      };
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
    onClick: (event) => {
      if (detach.current !== null) return;
      const last = gesture.current;
      gesture.current = null;
      const ofTheGesture =
        last !== null && last.target === event.currentTarget && (last.releasedAt === null || clockOf()() - last.releasedAt < VOICE_POINTER_CLICK_WINDOW_MS);
      if (ofTheGesture) return;
      latest.current.start();
      latest.current.release({ heldMs: 0, movedPx: 0, interrupted: false });
    },
  };
}
