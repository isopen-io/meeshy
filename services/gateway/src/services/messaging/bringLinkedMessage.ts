/**
 * CE QU'UN MESSAGE DOIT AU BRING QU'IL PORTE (#26050), une fois admis (`../bring/bringSendLink.ts`) : l'indicateur, le
 * masque de naissance, les enveloppes qui partent, et la notification d'une réponse que le serveur ne lit pas.
 */
import type { Message, Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { bringMessageMetadata, type BringMessageMetadata } from '@meeshy/shared/utils/bring-message';
import { BORN_MASKED_AT } from '../../socketio/maskedReaders';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { BatteryNotifier } from '../battery/batteryPush';
import { notifyBringReply } from '../bring/bringReplyNotification';
import { bringSendDepsOf, tellBringReplyOnce, type AdmittedBringLink } from '../bring/bringSendLink';
import { receptionPrefs } from '../bring/bringLaw';
import type { AdmittedRelay } from '../e2ee/E2EEEnvelopeRelay';
import { isEndToEndMode } from './e2eePlaintextAdmission';

const logger = enhancedLogger.child({ module: 'BringLinkedMessage' });

type Link = AdmittedBringLink | undefined;

export const bringMetadataOf = (link: Link): BringMessageMetadata | Record<string, never> =>
  link ? bringMessageMetadata({ bringId: link.bringId, direction: link.direction }) : {};

export const bornMaskedFor = (link: Link): Pick<Prisma.MessageUncheckedCreateInput, 'userDeletions'> =>
  link?.hiddenFrom ? { userDeletions: { create: { userId: link.hiddenFrom, deletedAt: BORN_MASKED_AT } } } : {};

/** Rien ne part vers les appareils de qui la ligne est masquée ; les autres appareils de l'auteur la reçoivent. */
export const envelopesFor = (relay: AdmittedRelay, link: Link): AdmittedRelay =>
  link?.hiddenFrom ? { ...relay, envelopes: relay.envelopes.filter(({ userId }) => userId !== link.hiddenFrom) } : relay;

/** Chiffrée de bout en bout, la réponse s'annonce sans contenu, à la place de la notification du message. */
export const announcesAsBringReply = (link: Link, message: Pick<Message, 'encryptionMode'>): link is AdmittedBringLink =>
  link?.direction === 'reply' && isEndToEndMode(message.encryptionMode);

export async function notifyBringLinkReply(prisma: PrismaClient, notifications: BatteryNotifier, link: AdmittedBringLink, conversationId: string): Promise<void> {
  const { cache } = bringSendDepsOf(prisma);
  if (!(await tellBringReplyOnce(cache, link.bringId).catch(() => true))) return;
  const report = (message: string, error: unknown): void => logger.warn(message, { error });
  await notifyBringReply(
    { prisma, notifications, now: () => new Date(), showsPreview: async (userId) => (await receptionPrefs({ prisma, report }, userId)).showPreview },
    { bringId: link.bringId, fromUserId: link.fromUserId, toUserId: link.toUserId },
    conversationId,
  );
}
