import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { LapsedMessageSettlementService } from '../evidence/LapsedMessageSettlementService';
import { MessageLifetimeSweepService, type MessageLifetimeSweepOptions } from '../MessageLifetimeSweepService';

/**
 * LES DEUX PASSES D'UN MESSAGE ÉCHU, qui partent et s'arrêtent ensemble : l'une
 * dit sa fin à la conversation (#26334), l'autre retire son contenu de la base
 * (#26336). La première seule garderait en clair ce que plus personne ne voit.
 */
export type MessageLifetimeJobs = { readonly start: () => void; readonly stop: () => void };

export function messageLifetimeJobs(prisma: PrismaClient, options: Pick<MessageLifetimeSweepOptions, 'resolveManager'>): MessageLifetimeJobs {
  const jobs = [new MessageLifetimeSweepService(prisma, options), new LapsedMessageSettlementService(prisma)];
  return {
    start: () => jobs.forEach((job) => job.start()),
    stop: () => jobs.forEach((job) => job.stop()),
  };
}
