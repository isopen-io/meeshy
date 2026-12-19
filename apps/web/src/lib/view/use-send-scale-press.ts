import { useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';

import {
  SEND_BIGGER_STEP,
  SEND_SMALLER_STEP,
  sendPressEnd,
  sendPressMoved,
  sendPressStart,
  sendPressStep,
  type SendPress,
} from '@/lib/send/send-scale-press';

import { impact } from './haptics';

/**
 * **LE GESTE D'ENVOYER, BRANCHÉ SUR LE POINTEUR** (#23153, iOS `ComposerSendButton`) — la loi `send-scale-press` lit le
 * doigt ; l'hôte reçoit l'aperçu (`onPreview`, à chaque palier franchi, avec un retour haptique) et l'envoi
 * (`onSend`, au lâcher, UNE fois).
 *
 * - Le lâcher décide, pas le clic : un glissé qui finit hors du bouton envoie quand même (le pointeur est capturé),
 *   et le clic qui suit un lâcher est avalé — un geste, un envoi.
 * - Un clic sans pointeur (Entrée, Espace, lecteur d'écran) envoie à la taille par défaut. Le clic n'a jamais d'action
 *   par défaut : un bouton `submit` ne soumet pas sa forme une seconde fois.
 * - Les deux actions d'accessibilité d'iOS (« Envoyer en plus grand / plus petit ») sont Maj+↑ et Maj+↓, annoncées par
 *   `aria-keyshortcuts` et dites par `hint`. Une flèche SEULE ne fait rien : envoyer ne se déclenche pas par mégarde.
 */
const CLICK_AFTER_RELEASE_MS = 600;

type Tracked = { readonly pointerId: number; readonly x: number; readonly y: number; readonly at: number; readonly press: SendPress };

export type SendScalePress = {
  readonly handlers: {
    readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onClick: (event: ReactMouseEvent<HTMLElement>) => void;
    readonly onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  };
  readonly aria: { readonly 'aria-keyshortcuts'?: string; readonly 'aria-description'?: string };
};

const SCALE_KEYS: Readonly<Record<string, number>> = { ArrowUp: SEND_BIGGER_STEP, ArrowDown: SEND_SMALLER_STEP };

export function useSendScalePress(input: {
  readonly scales: boolean;
  readonly hint?: string;
  /** Faux : le pointeur posé prend le focus comme un bouton ordinaire (le commentaire) ; vrai par défaut, le champ le
   * garde et le clavier ne se ferme pas sous le doigt (le fil). */
  readonly keepsFieldFocus?: boolean;
  readonly onPreview: (step: number) => void;
  readonly onSend: (step: number | null) => void;
}): SendScalePress {
  const tracked = useRef<Tracked | null>(null);
  const releasedAt = useRef(Number.NEGATIVE_INFINITY);
  const latest = useRef(input);
  latest.current = input;

  const handlers: SendScalePress['handlers'] = {
    onPointerDown: (event) => {
      if (latest.current.keepsFieldFocus !== false) event.preventDefault();
      if (event.button !== 0) return;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* Un pointeur déjà relâché ne se capture pas : le geste reste un toucher. */
      }
      tracked.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, at: Date.now(), press: sendPressStart({ scales: latest.current.scales }) };
    },
    onPointerMove: (event) => {
      const current = tracked.current;
      if (current === null || current.pointerId !== event.pointerId) return;
      const press = sendPressMoved(current.press, { elapsedMs: Date.now() - current.at, dx: event.clientX - current.x, dy: event.clientY - current.y });
      tracked.current = { ...current, press };
      const before = sendPressStep(current.press);
      const after = sendPressStep(press);
      if (after === before) return;
      if (after !== null) impact('light');
      latest.current.onPreview(after ?? 0);
    },
    onPointerUp: (event) => {
      const current = tracked.current;
      if (current === null || current.pointerId !== event.pointerId) return;
      const outcome = sendPressEnd(current.press);
      tracked.current = null;
      releasedAt.current = Date.now();
      if (outcome.kind === 'send') latest.current.onSend(outcome.step);
    },
    onPointerCancel: (event) => {
      const current = tracked.current;
      if (current === null || current.pointerId !== event.pointerId) return;
      tracked.current = null;
      if (sendPressStep(current.press) !== null) latest.current.onPreview(0);
    },
    onClick: (event) => {
      event.preventDefault();
      if (Date.now() - releasedAt.current < CLICK_AFTER_RELEASE_MS) return;
      latest.current.onSend(null);
    },
    onKeyDown: (event) => {
      const step = event.shiftKey && latest.current.scales ? SCALE_KEYS[event.key] : undefined;
      if (step === undefined) return;
      event.preventDefault();
      latest.current.onSend(step);
    },
  };

  const aria = input.scales
    ? { 'aria-keyshortcuts': 'Shift+ArrowUp Shift+ArrowDown', ...(input.hint === undefined ? {} : { 'aria-description': input.hint }) }
    : {};
  return { handlers, aria };
}
