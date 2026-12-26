import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { EmailService } from '../services/EmailService';
import type { NotificationService } from '../services/notifications/NotificationService';
import { enhancedLogger } from '../utils/logger-enhanced';
import { BroadcastInAppSenderJob } from './broadcast-inapp-sender';
import { takeOverInterruptedBroadcasts, type TakeOver } from './broadcast-lifecycle';
import { BroadcastSenderJob } from './broadcast-sender';

const logger = enhancedLogger.child({ module: 'BroadcastResume' });

type Deps = {
  readonly prisma: PrismaClient;
  readonly emailService: Pick<EmailService, 'sendBroadcastEmail'>;
  readonly notifications: Pick<NotificationService, 'createSystemNotification'>;
  readonly now?: Date;
};

/** Relance les diffusions qu'un arrêt a coupées, là où elles en étaient ; les envois continuent après le retour. */
export async function resumeInterruptedBroadcasts({ prisma, emailService, notifications, now }: Deps): Promise<TakeOver> {
  const taken = await takeOverInterruptedBroadcasts(prisma, now);
  for (const { broadcastId, channel, runId } of taken.resumed) {
    const job = channel === 'email' ? new BroadcastSenderJob(prisma, emailService) : new BroadcastInAppSenderJob(prisma, notifications);
    logger.warn(`Broadcast ${broadcastId} resumed (${channel})`);
    job.execute(broadcastId, runId).catch((error: unknown) => logger.error(`Broadcast ${broadcastId} could not resume (${channel})`, error));
  }
  return taken;
}
