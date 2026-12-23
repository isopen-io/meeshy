/**
 * Les ouvertures interrompues de My Kernel (#26124).
 *
 * Une interruption (écran fermé, réseau coupé, app arrêtée) n'est PAS un code
 * faux : elle n'avance ni l'échelle des échecs, ni sa pause, ni la destruction.
 * Elle se compte pourtant. La réponse à `startUnlock` permet de vérifier UN
 * code sur l'appareil : un client modifié pourrait en essayer sans fin en se
 * taisant. D'où des pauses propres, qui ne détruisent jamais, et une fenêtre de
 * 30 jours qu'une ouverture réussie n'efface pas : sinon chaque ouverture du
 * propriétaire rendrait des essais.
 *
 * La pause part de l'échéance de l'essai, jamais du moment où on la constate :
 * un essai abandonné la veille ne ferme pas la porte à qui revient.
 */
import { unset } from './kernel-writes';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** La fenêtre du plafond, et le nombre d'interruptions au-delà duquel chacune repose 24 h. */
export const KERNEL_INTERRUPTION_WINDOW_MS = 30 * DAY_MS;
export const KERNEL_INTERRUPTIONS_PER_WINDOW = 10;

const PAUSES_MS = [0, 0, 5 * MINUTE_MS, 15 * MINUTE_MS, HOUR_MS, 6 * HOUR_MS] as const;

export type KernelInterruptions = {
  readonly interruptedOpenings?: number | null;
  readonly interruptedAt?: Date | null;
  readonly interruptedWindowAt?: Date | null;
  readonly interruptedInWindow?: number | null;
};

/** La pause après `inARow` interruptions de suite, dont `inWindow` dans la fenêtre de 30 jours. */
export function kernelInterruptionPauseMs(inARow: number, inWindow: number): number {
  if (inARow < 1) return 0;
  if (inWindow > KERNEL_INTERRUPTIONS_PER_WINDOW) return DAY_MS;
  return PAUSES_MS[inARow - 1] ?? DAY_MS;
}

/** Les compteurs après une interruption de plus, échue à `at`. */
export function afterInterruption(ledger: KernelInterruptions, at: Date) {
  const started = ledger.interruptedWindowAt;
  const sameWindow = Boolean(started && at.getTime() - started.getTime() < KERNEL_INTERRUPTION_WINDOW_MS);
  return {
    interruptedOpenings: (ledger.interruptedOpenings ?? 0) + 1,
    interruptedAt: at,
    interruptedWindowAt: sameWindow && started ? started : at,
    interruptedInWindow: sameWindow ? (ledger.interruptedInWindow ?? 0) + 1 : 1,
  };
}

/** Une pause, ou le plafond : de quoi marquer davantage le journal. */
export function interruptionsAreMany({ interruptedOpenings, interruptedInWindow }: KernelInterruptions): boolean {
  return (interruptedOpenings ?? 0) >= 3 || (interruptedInWindow ?? 0) > KERNEL_INTERRUPTIONS_PER_WINDOW;
}

/** Le propriétaire est prévenu dès la 5e de suite, puis dès le plafond atteint ; l'envoi se borne à un par 24 h. */
export function interruptionsAreNotified({ interruptedOpenings, interruptedInWindow }: KernelInterruptions): boolean {
  return (interruptedOpenings ?? 0) >= 5 || (interruptedInWindow ?? 0) >= KERNEL_INTERRUPTIONS_PER_WINDOW;
}

/** L'heure à laquelle une ouverture redevient possible, ou `null` si rien n'attend. */
export function interruptionRetryAt(ledger: KernelInterruptions, now: Date): Date | null {
  if (!ledger.interruptedAt) return null;
  const pause = kernelInterruptionPauseMs(ledger.interruptedOpenings ?? 0, ledger.interruptedInWindow ?? 0);
  const until = new Date(ledger.interruptedAt.getTime() + pause);
  return until > now ? until : null;
}

/** « Les interruptions n'ont pas bougé depuis la lecture » : condition d'une écriture. */
export function sameInterruptions({ interruptedAt }: KernelInterruptions) {
  return interruptedAt ? { interruptedAt } : unset('interruptedAt');
}
