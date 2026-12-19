/**
 * Le câblage de la distance d'un Sang (#18752) : la position du Sang (base, horloge, drapeau, cadence
 * stricte sur le Redis natif) et le cache de la batterie, pour le registre scellé et le verrou de paire.
 * Les gestes qui changent une position, un voile, un lien ou un compte la rejouent par les fonctions
 * `…After` : best-effort, jamais levantes — la distance expire d'elle-même en une heure au plus.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import { bloodLocationDepsOf } from '../bloodLocation/bloodLocationDeps';
import {
  refreshBloodDistanceBetween,
  refreshBloodDistancesAfterMove,
  refreshBloodDistancesAround,
  type BloodDistanceDeps,
} from './bloodDistanceRelay';

type Params = { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined; readonly report?: (error: unknown) => void };

export function bloodDistanceDepsOf(params: Params): BloodDistanceDeps {
  return {
    location: bloodLocationDepsOf({ prisma: params.prisma, io: params.io, report: params.report }),
    cache: batteryRelayDepsOf(params).cache,
    io: params.io,
  };
}

const guarded = async (params: Params, run: () => Promise<void>): Promise<void> => {
  try {
    await run();
  } catch (error) {
    params.report?.(error);
  }
};

/** Un point vient d'être rangé : ses paires se recalculent (cadence par compte). */
export const refreshBloodDistancesAfterMoveOf = (params: Params, userId: string): Promise<void> =>
  guarded(params, () => refreshBloodDistancesAfterMove(bloodDistanceDepsOf(params), userId));

/** Le voile, l'historique ou le compte de `userId` a changé : toutes ses paires se rejouent. */
export const refreshBloodDistancesAroundOf = (params: Params, userId: string): Promise<void> =>
  guarded(params, () => refreshBloodDistancesAround(bloodDistanceDepsOf(params), userId));

/** Un lien, un blocage, un consentement, une coupure ou un fantôme ciblé a changé entre deux comptes. */
export const refreshBloodDistanceBetweenOf = (params: Params, pair: { readonly userA: string; readonly userB: string }): Promise<void> =>
  guarded(params, () => refreshBloodDistanceBetween(bloodDistanceDepsOf(params), pair));
