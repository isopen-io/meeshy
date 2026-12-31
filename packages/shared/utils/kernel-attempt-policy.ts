/**
 * L'échelle d'échecs du Kernel (coffre privé chiffré), UNE pour la passerelle
 * et les trois clients. La passerelle l'APPLIQUE (elle seule compte les essais) ;
 * iOS (`KernelAttemptPolicy`), Android et le web ne font que l'AFFICHER
 * (« encore 2 essais avant une pause d'1 h », écran du dernier avertissement).
 *
 * Demande du porteur (2026-12-04) :
 *   3 échecs  → pause 1 h + courriel (heure, position, appareil)
 *   5 échecs  → pause 12 h + courriel proposant de tout supprimer
 *   7 échecs  → pause 48 h + courriel proposant de tout supprimer
 *   « au-delà de 9 fois de suite » → destruction totale et remise à zéro
 *
 * Lecture retenue (L1 de la conception) : la destruction tombe au 10e échec
 * consécutif ; les 8e et 9e reposent 48 h chacun, le 9e envoie le dernier
 * avertissement. Le seuil est la SEULE constante `KERNEL_DESTROY_AT` : la passer
 * à 9 fait du 8e échec le dernier avertissement, sans autre changement.
 *
 * Un seul compteur par coffre, et seul le code du KERNEL l'avance (#26902) : un
 * code de dossier faux ne compte pour rien. Seule une ouverture du Kernel le
 * remet à zéro.
 *
 * Vecteurs : `packages/shared/fixtures/kernel-attempt-policy.vectors.json`,
 * rejoués par Swift et Kotlin.
 */

/** Le n-ième échec CONSÉCUTIF qui détruit le coffre. Décision ouverte : 9 ou 10. */
export const KERNEL_DESTROY_AT = 10;

const HOUR_MS = 60 * 60 * 1000;

/** Les paliers fixes de la demande : échec n° → pause et courriel. */
const KERNEL_PAUSE_STEPS: ReadonlyArray<{ at: number; lockMs: number; email: KernelAlertEmail }> = [
  { at: 3, lockMs: 1 * HOUR_MS, email: 'first-alert' },
  { at: 5, lockMs: 12 * HOUR_MS, email: 'offer-destroy' },
  { at: 7, lockMs: 48 * HOUR_MS, email: 'offer-destroy' },
];

/** Au-delà du 7e échec, chaque échec avant la destruction repose 48 h. */
const KERNEL_LATE_LOCK_MS = 48 * HOUR_MS;

/**
 * Le courriel envoyé à l'utilisateur après un échec :
 * - `first-alert` (E1) : 3e échec, détails de l'appareil, pause d'1 h ;
 * - `offer-destroy` (E2, E3) : détails + bouton « Tout supprimer maintenant » ;
 * - `final-warning` (E4) : le prochain échec détruit le coffre ;
 * - `destroyed` (E5) : le coffre vient d'être détruit.
 */
export type KernelAlertEmail = 'first-alert' | 'offer-destroy' | 'final-warning' | 'destroyed';

export interface KernelAttemptOutcome {
  /** Durée de la pause imposée APRÈS cet échec, en millisecondes (0 = aucune). */
  readonly lockForMs: number;
  /** Le courriel à envoyer, ou `null`. */
  readonly email: KernelAlertEmail | null;
  /** Cet échec détruit-il le coffre ? */
  readonly destroy: boolean;
}

/**
 * Ce que provoque le `consecutiveFailures`-ième échec consécutif (compté APRÈS
 * l'échec qu'on vient d'enregistrer, donc ≥ 1). Fonction PURE.
 */
export function kernelAttemptPolicy(
  consecutiveFailures: number,
  destroyAt: number = KERNEL_DESTROY_AT
): KernelAttemptOutcome {
  const n = Math.floor(consecutiveFailures);
  if (!Number.isFinite(n) || n < 1) return { lockForMs: 0, email: null, destroy: false };
  if (n >= destroyAt) return { lockForMs: 0, email: 'destroyed', destroy: true };

  const lastPauseStep = KERNEL_PAUSE_STEPS[KERNEL_PAUSE_STEPS.length - 1]!;
  if (n > lastPauseStep.at) {
    return {
      lockForMs: KERNEL_LATE_LOCK_MS,
      email: n === destroyAt - 1 ? 'final-warning' : 'offer-destroy',
      destroy: false,
    };
  }
  const step = KERNEL_PAUSE_STEPS.find((s) => s.at === n);
  if (!step) return { lockForMs: 0, email: null, destroy: false };
  return {
    lockForMs: step.lockMs,
    email: n === destroyAt - 1 ? 'final-warning' : step.email,
    destroy: false,
  };
}

/**
 * Combien d'essais l'utilisateur peut-il encore faire, à partir de
 * `consecutiveFailures` échecs, avant la prochaine conséquence (pause ou
 * destruction) ? Sert l'écran N3 : « encore 2 essais avant une pause d'1 h ».
 * Rend aussi la nature de cette conséquence.
 */
export function kernelAttemptsBeforeNextConsequence(
  consecutiveFailures: number,
  destroyAt: number = KERNEL_DESTROY_AT
): { readonly attempts: number; readonly consequence: 'pause' | 'destroy'; readonly lockForMs: number } {
  const start = Math.max(0, Math.floor(consecutiveFailures));
  for (let next = start + 1; next <= destroyAt; next++) {
    const outcome = kernelAttemptPolicy(next, destroyAt);
    if (outcome.destroy) return { attempts: next - start, consequence: 'destroy', lockForMs: 0 };
    if (outcome.lockForMs > 0) return { attempts: next - start, consequence: 'pause', lockForMs: outcome.lockForMs };
  }
  return { attempts: 0, consequence: 'destroy', lockForMs: 0 };
}

/** Le prochain échec détruit-il le coffre ? (écran N5, dernier avertissement) */
export function kernelNextFailureDestroys(
  consecutiveFailures: number,
  destroyAt: number = KERNEL_DESTROY_AT
): boolean {
  return Math.floor(consecutiveFailures) + 1 >= destroyAt;
}

/** Un courriel qui porte le bouton « Tout supprimer maintenant » (E2, E3, E4). */
export function kernelEmailOffersDestroy(email: KernelAlertEmail | null): boolean {
  return email === 'offer-destroy' || email === 'final-warning';
}

/**
 * L'effacement se propose-t-il après `consecutiveFailures` échecs (#26091) ?
 * Dérivé de l'échelle : dès le premier échec dont le courriel le propose (le 5e),
 * puis sans se retirer, même à un échec sans courriel (le 6e). L'app et le
 * courriel lisent cette loi ; avant, l'app ne montre rien.
 */
export function kernelOffersDestroy(
  consecutiveFailures: number,
  destroyAt: number = KERNEL_DESTROY_AT
): boolean {
  const failures = Math.min(Math.floor(consecutiveFailures), destroyAt);
  for (let n = 1; n <= failures; n++) {
    if (kernelEmailOffersDestroy(kernelAttemptPolicy(n, destroyAt).email)) return true;
  }
  return false;
}

/** Le temps minimal, en ms, pour atteindre la destruction depuis zéro échec. */
export function kernelMinimumTimeToDestroyMs(destroyAt: number = KERNEL_DESTROY_AT): number {
  let total = 0;
  for (let n = 1; n < destroyAt; n++) total += kernelAttemptPolicy(n, destroyAt).lockForMs;
  return total;
}
