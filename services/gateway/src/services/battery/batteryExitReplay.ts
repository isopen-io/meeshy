/**
 * LES SORTIES DE COMPTE À REJOUER AU RETOUR DE REDIS (#21097).
 *
 * Pendant une vraie panne, le cache de chaque passerelle se replie sur SA mémoire : une réconciliation de sortie y
 * lit un registre vide et n'efface rien de ce que Redis garde pour toute la flotte. Rien de partagé ne peut alors
 * porter le marqueur (Redis est justement absent) : il vit dans la passerelle qui a traité la sortie, et c'est elle
 * qui la rejoue dès que Redis répond de nouveau. Une passerelle qui redémarre entre-temps perd ses marqueurs : le pas
 * suivant de chaque émetteur rejuge l'accès sous son verrou, et tout l'état de batterie expire en 24 h au plus.
 *
 * Bornes : une sortie se rejoue au plus {@link MAX_ATTEMPTS} fois et pendant la durée de vie de l'état de batterie
 * ({@link BATTERY_CONFIG.stateTtlSeconds}), au-delà de laquelle il n'y a plus rien à effacer ; la file garde au plus
 * {@link MAX_PENDING} comptes. La minuterie n'est armée que tant qu'il reste une sortie à rejouer.
 */
import { BATTERY_CONFIG } from '@meeshy/shared/types/battery';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { guardedInterval } from '../../utils/guarded-timer';

export type BatteryExitReplay = {
  readonly userId: string;
  /** Redis répond-il, À CET INSTANT ? Tant que non, le rejeu attend. */
  readonly reachable: () => Promise<boolean>;
  /** La réconciliation à rejouer ; elle se remet elle-même en file si elle retombe sur une panne. */
  readonly replay: () => Promise<void>;
};

type Pending = BatteryExitReplay & { readonly firstNotedAt: number; readonly attempts: number };

export const BATTERY_EXIT_REPLAY_INTERVAL_MS = 15_000;
const MAX_ATTEMPTS = 5;
const MAX_PENDING = 10_000;
const logger = enhancedLogger.child({ module: 'batteryExitReplay' });

const pending = new Map<string, Pending>();
let timer: NodeJS.Timeout | null = null;

/** Met une sortie en file ; une sortie déjà en file garde sa date et compte une tentative de plus. */
export function noteBatteryExitToReplay(exit: BatteryExitReplay, now: number = Date.now()): void {
  const known = pending.get(exit.userId);
  const attempts = (known?.attempts ?? 0) + (known ? 1 : 0);
  const firstNotedAt = known?.firstNotedAt ?? now;
  if (attempts >= MAX_ATTEMPTS || now - firstNotedAt > BATTERY_CONFIG.stateTtlSeconds * 1000) {
    pending.delete(exit.userId);
    logger.warn('battery exit replay abandoned', { attempts });
    return;
  }
  if (!known && pending.size >= MAX_PENDING) {
    logger.warn('battery exit replay queue full, exit dropped', { size: pending.size });
    return;
  }
  pending.set(exit.userId, { ...exit, firstNotedAt, attempts });
  arm();
}

/** Les comptes dont la sortie attend son rejeu. */
export function pendingBatteryExits(): readonly string[] {
  return [...pending.keys()];
}

/**
 * Une passe : chaque sortie en file dont Redis répond se rejoue, puis quitte la file. Une réconciliation qui retombe
 * sur une panne s'y remet d'elle-même ; une qui lève y reste pour la passe suivante, une tentative de plus comptée.
 */
export async function replayBatteryExits(): Promise<void> {
  for (const exit of [...pending.values()]) {
    if (!(await exit.reachable())) continue;
    const failed = await exit.replay().then(
      () => false,
      (error: unknown) => {
        logger.warn('battery exit replay failed', { error: error instanceof Error ? error.message : String(error) });
        return true;
      },
    );
    // Une réconciliation retombée sur une panne s'est remise en file elle-même (l'entrée a changé) : elle y reste.
    if (pending.get(exit.userId) !== exit) continue;
    if (failed) noteBatteryExitToReplay(pendingExitOf(exit));
    else pending.delete(exit.userId);
  }
  if (pending.size === 0) stopTimer();
}

/** Vide la file et arrête la minuterie (fin de processus, témoins). */
export function stopBatteryExitReplay(): void {
  pending.clear();
  stopTimer();
}

const pendingExitOf = ({ userId, reachable, replay }: Pending): BatteryExitReplay => ({ userId, reachable, replay });

function arm(): void {
  if (timer !== null) return;
  timer = guardedInterval({
    name: 'battery-exit-replay',
    run: replayBatteryExits,
    everyMs: BATTERY_EXIT_REPLAY_INTERVAL_MS,
    logger: { error: (message) => logger.error('[BATTERY_EXIT_REPLAY] Error', { error: message }) },
  });
  timer.unref?.();
}

function stopTimer(): void {
  if (timer !== null) clearInterval(timer);
  timer = null;
}
