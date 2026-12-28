/**
 * Retirer les notifications qu'une mention retirée avait produites : l'accès que la mention ouvrait vient d'être
 * révoqué, donc leur `view_post` mènerait à un contenu fermé, et elles gardent une copie de l'extrait.
 *
 * `createPostMentionNotificationsBatch` écrit `postId` dans `context` ET dans `metadata` : les deux chemins se
 * cherchent. L'ensemble est borné par les partants d'une seule édition.
 *
 * Best-effort, ne lève jamais : une notification survivante ne transforme pas une édition réussie en 500.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { getSharedNotificationService } from '../notifications/notification-service-registry';
import { retractNotificationsMatching } from '../notifications/retractNotificationsMatching';
import type { RetractedNotificationAnnouncer } from '../notifications/retractedNotifications';

export type RetractMentionPrisma = Pick<PrismaClient, 'notification'>;

/** Les deux types que le dépôt utilise pour une mention (`mention` est l'alias historique). */
const MENTION_TYPES = ['user_mentioned', 'mention'] as const;

export async function retractMentionNotifications(params: {
  prisma: RetractMentionPrisma;
  postId: string;
  departedUserIds: readonly string[];
  /** Défaut = le service partagé du processus, le seul câblé avec `io` ; hors serveur, les lignes partent sans annonce. */
  announcer?: RetractedNotificationAnnouncer;
  onError?: (error: unknown) => void;
}): Promise<void> {
  if (params.departedUserIds.length === 0) return;
  try {
    await retractNotificationsMatching(params.prisma, params.announcer ?? getSharedNotificationService() ?? null, {
      filter: {
        userId: { $in: params.departedUserIds.map((id) => ({ $oid: id })) },
        type: { $in: [...MENTION_TYPES] },
        $or: [{ 'context.postId': params.postId }, { 'metadata.postId': params.postId }],
      },
    });
  } catch (error) {
    params.onError?.(error);
  }
}
