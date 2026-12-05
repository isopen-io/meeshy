/**
 * Le BALAYAGE du SOS (#14148, #21115) : l'escalade aux Proches désignés, le numéro d'urgence et
 * l'expiration. Une minuterie par processus, un verrou Redis par passe pour qu'une flotte de
 * passerelles n'escalade pas deux fois. Armé à la première socket ET au premier déclenchement.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { sosRelayDepsOf } from '../../services/sos/sosDeps';
import { sweepSos, type SosRelayDeps } from '../../services/sos/sosRelay';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { guardedInterval } from '../../utils/guarded-timer';
import type { ServerEmitIO } from '../serverEmit';

const logger = enhancedLogger.child({ module: 'SosHandler' });

export const SOS_SWEEP_INTERVAL_MS = 15_000;
const SWEEP_LOCK_KEY = 'sos:sweep-lock';
const SWEEP_LOCK_SECONDS = 12;

/** Une passe du balayage, sous verrou partagé : rend `null` quand une autre passerelle la tient. */
export async function runSosSweep(relay: SosRelayDeps): Promise<number | null> {
  if (!(await relay.cache.setnx(SWEEP_LOCK_KEY, String(relay.now()), SWEEP_LOCK_SECONDS))) return null;
  return sweepSos(relay);
}

let sweep: NodeJS.Timeout | null = null;

/** Idempotent : le premier appel arme la minuterie du processus, les suivants ne font rien. */
export function ensureSosSweep(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): void {
  if (sweep !== null) return;
  const relay = sosRelayDepsOf(params);
  sweep = guardedInterval({
    name: 'sos-sweep',
    run: () => runSosSweep(relay),
    everyMs: SOS_SWEEP_INTERVAL_MS,
    logger: { error: (message) => logger.error('[SOS_SWEEP] Error', { error: message }) },
  });
  sweep.unref?.();
}

export function stopSosSweep(): void {
  if (sweep !== null) clearInterval(sweep);
  sweep = null;
}
