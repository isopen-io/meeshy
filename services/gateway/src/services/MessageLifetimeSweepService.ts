import { MESSAGE_ATTACHMENT_ORDER } from './attachments/attachmentOrder';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { hasPerReaderEphemeralDeadline } from '@meeshy/shared/utils/ephemeral-countdown';
import { broadcastMessageMutation, type MessageMutationManager } from '../socketio/broadcastMessageMutation';
import { guardedInterval } from '../utils/guarded-timer';
import { enhancedLogger } from '../utils/logger-enhanced';
import { unsetOrNull } from '../utils/prisma-unset';
import { getSharedDeliveryQueue } from './delivery-queue-registry';
import {
  applyMessageRemovalEffects,
  recomputeConversationLastMessageAt,
  type RetractedNotificationAnnouncer,
} from './messaging/messageRemovalEffects';
import { retractMessageNotifications } from './messaging/retractMessageNotifications';
import { getSharedNotificationService } from './notifications/notification-service-registry';

const log = enhancedLogger.child({ module: 'MessageLifetimeSweepService' });

/**
 * #26334 — le balayage qui ANNONCE la fin de vie d'un message, et ne détruit
 * RIEN.
 *
 * La lecture est déjà close à la seconde (`messageLifetimeOpen`,
 * `isWithinMessageLifetime`) : ce passage ne ferme aucune fuite, il prévient
 * les écrans qui tiennent encore la bulle (`message:expired`, que les anciens
 * clients connaissent), rend justes l'aperçu, le rang et les pastilles, et
 * retire les notifications qui gardent un extrait.
 *
 * ─── CE QU'IL ÉCRIT ─────────────────────────────────────────────────────────
 *
 * `lifetimeAnnouncedAt` réclame la ligne : une écriture conditionnelle, donc
 * une seule annonce même si deux passes se croisent. `deletedAt` est posé dans
 * la même écriture : c'est la pierre tombale que `/sync` sert et que toute
 * lecture respecte déjà. Contenu, pièces, traductions et métadonnées restent :
 * les deux dates ensemble disent « échu et conservé », ce dont la conservation
 * (#26336) a besoin pour le distinguer d'une suppression voulue.
 *
 * ─── CE QU'IL LAISSE À L'AUTRE BALAYAGE ─────────────────────────────────────
 *
 * Une flamme ou une vue unique a PROMIS d'être détruite. Poser `deletedAt` la
 * sortirait du prédicat d'`ExpiredMessagesCleanupService`, et son contenu
 * survivrait à sa promesse. Elle est donc annoncée et tue à la lecture, et sa
 * destruction — avec le décompte qui l'accompagne — reste où elle est.
 */

const LAPSED_SELECT = {
  id: true,
  conversationId: true,
  senderId: true,
  content: true,
  metadata: true,
  messageType: true,
  deletedAt: true,
  expiresAt: true,
  isViewOnce: true,
  effectFlags: true,
  ephemeralDuration: true,
  lifetimeEndsAt: true,
  attachments: { select: { mimeType: true, isViewOnce: true }, orderBy: MESSAGE_ATTACHMENT_ORDER },
} as const;

type LapsedRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly content: string | null;
  readonly metadata: unknown;
  readonly messageType: string | null;
  readonly deletedAt: Date | null;
  readonly expiresAt: Date | null;
  readonly isViewOnce: boolean | null;
  readonly effectFlags: number | null;
  readonly ephemeralDuration: number | null;
  readonly lifetimeEndsAt: Date | null;
  readonly attachments: ReadonlyArray<{ readonly mimeType: string | null; readonly isViewOnce: boolean | null }>;
};

/** Un message dont la DESTRUCTION est promise ailleurs : flamme, vue unique, échéance propre. */
export const promisesDestruction = (row: Pick<LapsedRow, 'expiresAt' | 'isViewOnce' | 'effectFlags' | 'ephemeralDuration' | 'attachments'>): boolean =>
  row.expiresAt != null ||
  row.isViewOnce === true ||
  ((row.effectFlags ?? 0) & MESSAGE_EFFECT_FLAGS.VIEW_ONCE) !== 0 ||
  hasPerReaderEphemeralDeadline(row) ||
  row.attachments.some((attachment) => attachment.isViewOnce === true);

export const MESSAGE_LIFETIME_SWEEP_INTERVAL_MS = 60 * 1000;

export type MessageLifetimeSweepOptions = {
  readonly batchSize?: number;
  readonly now?: () => Date;
  /** Résolu à CHAQUE annonce : le manager Socket.IO n'existe pas encore à la construction. */
  readonly resolveManager?: () => MessageMutationManager | null | undefined;
};

export class MessageLifetimeSweepService {
  private interval: ReturnType<typeof setInterval> | null = null;
  private readonly batchSize: number;
  private readonly now: () => Date;
  private readonly resolveManager: () => MessageMutationManager | null | undefined;

  constructor(private readonly prisma: PrismaClient, options: MessageLifetimeSweepOptions = {}) {
    this.batchSize = options.batchSize ?? 500;
    this.now = options.now ?? (() => new Date());
    this.resolveManager = options.resolveManager ?? (() => null);
  }

  start(intervalMs: number = MESSAGE_LIFETIME_SWEEP_INTERVAL_MS): void {
    void this.sweep().catch((err) => log.warn('initial sweep failed', { err }));
    this.interval = guardedInterval({ name: 'message-lifetime-sweep', everyMs: intervalMs, logger: log, run: () => {
      void this.sweep().catch((err) => log.warn('scheduled sweep failed', { err }));
    } });
    this.interval.unref?.();
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
  }

  async sweep(
    announcer: RetractedNotificationAnnouncer | undefined = getSharedNotificationService(),
  ): Promise<{ announced: number }> {
    const now = this.now();
    const candidates = (await this.prisma.message.findMany({
      where: {
        AND: [
          { lifetimeEndsAt: { isSet: true } },
          { lifetimeEndsAt: { not: null } },
          { lifetimeEndsAt: { lte: now } },
          unsetOrNull('lifetimeAnnouncedAt'),
        ],
      },
      select: LAPSED_SELECT,
      orderBy: { lifetimeEndsAt: 'asc' },
      take: this.batchSize,
    })) as LapsedRow[];

    // Second filet, comme le balayage des éphémères : `$lt` peut suivre l'ordre
    // BSON total, où un nul passe avant toute date.
    const lapsed = candidates.filter((row) => row.lifetimeEndsAt instanceof Date && row.lifetimeEndsAt.getTime() <= now.getTime());
    if (lapsed.length === 0) return { announced: 0 };

    const alreadyGone = lapsed.filter((row) => row.deletedAt !== null && row.deletedAt !== undefined);
    if (alreadyGone.length > 0) {
      await this.prisma.message.updateMany({ where: { id: { in: alreadyGone.map((row) => row.id) } }, data: { lifetimeAnnouncedAt: now } });
    }

    const living = lapsed.filter((row) => !alreadyGone.includes(row));
    const authors = await this.accountsOf(living);
    let announced = 0;
    for (const row of living) {
      try {
        if (await this.close(row, authors.get(row.senderId) ?? null, now, announcer)) announced += 1;
      } catch (err) {
        log.warn('lapsed message not announced', { messageId: row.id, err });
      }
    }
    log.info('message lifetimes swept', { announced, saturated: candidates.length === this.batchSize });
    return { announced };
  }

  /** Lus à part : `sender` est une relation REQUISE, et un expéditeur disparu ferait rejeter toute la page (#6501). */
  private async accountsOf(rows: readonly LapsedRow[]): Promise<ReadonlyMap<string, string | null>> {
    const ids = [...new Set(rows.map((row) => row.senderId))];
    if (ids.length === 0) return new Map();
    const participants = await this.prisma.participant.findMany({ where: { id: { in: ids } }, select: { id: true, userId: true }, take: ids.length });
    return new Map(participants.map((participant) => [participant.id, participant.userId]));
  }

  private async close(
    row: LapsedRow,
    senderUserId: string | null,
    now: Date,
    announcer: RetractedNotificationAnnouncer | undefined,
  ): Promise<boolean> {
    const destroyedElsewhere = promisesDestruction(row);
    const { count } = await this.prisma.message.updateMany({
      where: { id: row.id, AND: [unsetOrNull('lifetimeAnnouncedAt'), unsetOrNull('deletedAt')] },
      data: { lifetimeAnnouncedAt: now, ...(destroyedElsewhere ? {} : { deletedAt: now }) },
    });
    if (count === 0) return false;

    await (destroyedElsewhere
      ? this.silence(row, announcer)
      : applyMessageRemovalEffects(
          this.prisma,
          {
            id: row.id,
            conversationId: row.conversationId,
            senderId: row.senderId,
            senderUserId,
            messageType: row.messageType,
            attachmentMimeTypes: row.attachments.map((attachment) => attachment.mimeType ?? ''),
            content: row.content,
            metadata: row.metadata,
          },
          announcer,
          { cause: 'expired', keepsContent: true },
        ));
    await this.announce(row, senderUserId);
    return true;
  }

  /** Ce qui garde un extrait hors de la base des messages se tait ; le décompte suit la destruction. */
  private async silence(row: LapsedRow, announcer: RetractedNotificationAnnouncer | undefined): Promise<void> {
    const steps = [
      getSharedDeliveryQueue()?.purgeMessage(row.id),
      retractMessageNotifications(this.prisma, row.id, announcer),
      recomputeConversationLastMessageAt(this.prisma, row.conversationId, { onlyIfMoved: true }),
    ];
    const outcomes = await Promise.allSettled(steps);
    outcomes.forEach((outcome) => {
      if (outcome.status === 'rejected') log.warn('lapsed message effect failed', { messageId: row.id, err: outcome.reason });
    });
  }

  private async announce(row: LapsedRow, senderUserId: string | null): Promise<void> {
    const manager = this.resolveManager();
    if (!manager) return;
    await broadcastMessageMutation({
      prisma: this.prisma,
      manager,
      conversationId: row.conversationId,
      actorUserId: senderUserId ?? row.senderId,
      eventType: 'expired',
      authorId: row.senderId,
      messageId: row.id,
      payload: { messageId: row.id, conversationId: row.conversationId },
      onError: (err) => log.warn('lapsed message broadcast failed', { messageId: row.id, err }),
    });
  }
}
