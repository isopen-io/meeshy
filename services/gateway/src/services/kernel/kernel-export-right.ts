/**
 * Qui peut exporter hors du Kernel (#26949). Le contenu se déchiffre sur l'appareil : la passerelle ne retient aucun octet, elle
 * dit si l'app montre le geste. Une lecture qui échoue répond non.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { gloryStanding } from '@meeshy/shared/utils/game/glory';
import { mayExportKernel } from '@meeshy/shared/utils/kernel-export';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { loggablePrismaError } from '../../utils/prisma-error-log';
import { gloryTotalFromLedger } from '../game/GloryService';
import { MythicSeatService } from '../game/MythicSeatService';

const logger = enhancedLogger.child({ module: 'KernelExportRight' });

export type KernelExportRight = (userId: string) => Promise<boolean>;

export const kernelExportRight = (prisma: PrismaClient): KernelExportRight => async (userId) => {
  try {
    const [account, glory, mythicSeat] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { role: true } }),
      gloryTotalFromLedger(prisma, userId),
      new MythicSeatService(prisma).seatOf(userId),
    ]);
    return account !== null && mayExportKernel({ rank: gloryStanding({ glory, mythicSeat }).rank, role: account.role });
  } catch (error) {
    logger.warn('Droit d’exporter illisible : export fermé', { error: loggablePrismaError(error) });
    return false;
  }
};
