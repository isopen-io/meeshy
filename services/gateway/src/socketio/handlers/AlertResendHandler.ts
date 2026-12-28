/**
 * Le BALAYAGE des alertes de santé non reçues (#26472) : une chute ou un « je ne me sens pas bien » qu'aucun appareil
 * d'un Sang n'a reçu repart. Une minuterie par processus, un verrou Redis par passe ; armé à la première socket ET au
 * premier rapport. Les renvois du SOS suivent son propre balayage (`SosHandler.ts`).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { fallRelayDepsOf } from '../../services/fallDetection/fallDeps';
import { sweepOwedFalls, type FallRelayDeps } from '../../services/fallDetection/fallRelay';
import { unwellRelayDepsOf } from '../../services/unwell/unwellDeps';
import { sweepOwedUnwells, type UnwellRelayDeps } from '../../services/unwell/unwellRelay';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { guardedInterval } from '../../utils/guarded-timer';
import type { ServerEmitIO } from '../serverEmit';

const logger = enhancedLogger.child({ module: 'AlertResendHandler' });

export const ALERT_RESEND_INTERVAL_MS = 15_000;
const SWEEP_LOCK_KEY = 'health-alerts:resend-lock';
const SWEEP_LOCK_SECONDS = 12;

export type AlertResendRelays = { readonly fall: FallRelayDeps; readonly unwell: UnwellRelayDeps };

/** Une passe, sous verrou partagé : rend `null` quand une autre passerelle la tient. L'échec d'une famille ne retient pas l'autre. */
export async function runAlertResendSweep({ fall, unwell }: AlertResendRelays): Promise<number | null> {
  if (!(await fall.cache.setnx(SWEEP_LOCK_KEY, String(fall.now()), SWEEP_LOCK_SECONDS))) return null;
  const outcomes = await Promise.allSettled([sweepOwedFalls(fall), sweepOwedUnwells(unwell)]);
  const failed = outcomes.find((outcome) => outcome.status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
  return outcomes.reduce((total, outcome) => total + (outcome.status === 'fulfilled' ? outcome.value : 0), 0);
}

let sweep: NodeJS.Timeout | null = null;

/** Idempotent : le premier appel arme la minuterie du processus, les suivants ne font rien. */
export function ensureAlertResendSweep(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): void {
  if (sweep !== null) return;
  const relays: AlertResendRelays = { fall: fallRelayDepsOf(params), unwell: unwellRelayDepsOf(params) };
  sweep = guardedInterval({
    name: 'alert-resend-sweep',
    run: () => runAlertResendSweep(relays),
    everyMs: ALERT_RESEND_INTERVAL_MS,
    logger: { error: (message) => logger.error('[ALERT_RESEND] Error', { error: message }) },
  });
  sweep.unref?.();
}

export function stopAlertResendSweep(): void {
  if (sweep !== null) clearInterval(sweep);
  sweep = null;
}
