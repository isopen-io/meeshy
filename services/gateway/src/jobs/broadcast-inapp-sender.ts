import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { NotificationService } from '../services/notifications/NotificationService';
import { mapFanOut } from '../services/notifications/notificationFanOutBudget';
import { enhancedLogger } from '../utils/logger-enhanced';
import { stoppedInAppMessage } from './broadcast-lifecycle';
import { readAgain, recipientPage } from './broadcast-paging';
import { inAppNotificationId, objectId, readProgress, writeBroadcast } from './broadcast-progress';
import { broadcastsStopping, followBroadcast } from './broadcast-running';
import { buildBroadcastRecipientFilter, localizedBroadcastText, type BroadcastTargeting } from './broadcast-recipients';
import {
  RECIPIENT_LANG_SELECT,
  recipientLanguage,
  recipientLanguages,
  type RecipientLanguagePrefs,
} from '../utils/recipient-language';

const logger = enhancedLogger.child({ module: 'BroadcastInAppSenderJob' });

/** Les traductions sont prêtes. `SENDING`, `FAILED` : l'e-mail est parti, ou a échoué, depuis la réservation. */
const SENDABLE_STATUSES: ReadonlySet<string> = new Set(['READY', 'SENDING', 'SENT', 'FAILED']);
const BATCH_SIZE = 100;

type InAppNotifier = Pick<NotificationService, 'createSystemNotification'>;
type Broadcast = NonNullable<Awaited<ReturnType<PrismaClient['adminBroadcast']['findUnique']>>>;
type Recipient = { readonly id: string } & RecipientLanguagePrefs;
type Tally = { readonly sent: number; readonly failed: number };
type Outcome = 'sent' | 'failed' | 'muted';
/** La publication en cours, tenue par cet envoi : close, relancée ou reprise ailleurs, elle l'arrête. */
type Lock = Readonly<Record<string, unknown>>;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'Unknown error');

/**
 * Canal IN-APP d'une diffusion admin : une notification système « annonce »
 * par compte ciblé, dans la langue du destinataire, livrée par
 * `NotificationService.createSystemNotification` — donc `notification:new`
 * (toast web/iOS), compteurs, push APNs/FCM, sans rien réinventer.
 *
 * Indépendant du canal e-mail (`BroadcastSenderJob`) : il s'accumule sur une
 * diffusion déjà envoyée (`SENT`) et n'écrit jamais par-dessus un e-mail en
 * cours ou parti. Une reprise repart de la dernière page finie ; ceux qui ont
 * déjà leur annonce (`inAppNotificationId`) n'en reçoivent pas une seconde.
 */
export class BroadcastInAppSenderJob {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly notifications: InAppNotifier,
    private readonly options: { readonly retryDelaysMs?: readonly number[] } = {},
  ) {}

  /** `runId` : le jeton que la réservation a rendu ; l'envoi s'arrête dès qu'un autre le remplace. */
  execute(broadcastId: string, runId?: string): Promise<void> {
    return followBroadcast(this.publish(broadcastId, runId));
  }

  private async publish(broadcastId: string, runId: string | undefined): Promise<void> {
    const again = <T>(read: () => Promise<T>): Promise<T> => readAgain(read, this.options.retryDelaysMs);
    let tally: Tally | null = null;
    let lock: Lock = { _id: objectId(broadcastId), ...(runId === undefined ? {} : { inAppRunId: runId }) };
    try {
      const broadcast = await again(() => this.prisma.adminBroadcast.findUnique({ where: { id: broadcastId } }));
      if (!broadcast || !SENDABLE_STATUSES.has(broadcast.status)) {
        logger.error(`Broadcast ${broadcastId} not found or translations not ready (status=${broadcast?.status ?? 'none'})`);
        return;
      }
      lock = { ...lock, inAppSentAt: broadcast.inAppSentAt, inAppCompletedAt: null };
      tally = { sent: broadcast.inAppSentCount, failed: broadcast.inAppFailedCount };

      const { inAppCursorId } = await again(() => readProgress(this.prisma, broadcastId));
      const filter = await again(() => buildBroadcastRecipientFilter(this.prisma, (broadcast.targeting ?? {}) as BroadcastTargeting));
      for (let after = inAppCursorId; ; ) {
        const page = recipientPage(filter, { after, size: BATCH_SIZE });
        const users = await readAgain(() => this.prisma.user.findMany({ ...page, select: { id: true, ...RECIPIENT_LANG_SELECT } }), this.options.retryDelaysMs);
        const reached = await again(() => this.alreadyReached(broadcast, users));
        const outcomes = await mapFanOut(users, async (user) => (reached.has(user.id) ? 'sent' : this.deliverTo(broadcast, user)));
        tally = {
          sent: tally.sent + outcomes.filter((outcome) => outcome === 'sent').length,
          failed: tally.failed + outcomes.filter((outcome) => outcome === 'failed').length,
        };
        after = users[users.length - 1]?.id ?? after;
        const progress = { inAppSentCount: tally.sent, inAppFailedCount: tally.failed, ...(after === null ? {} : { inAppCursorId: objectId(after) }) };
        if (!(await again(() => writeBroadcast(this.prisma, lock, progress)))) {
          logger.error(`In-app broadcast ${broadcastId} is no longer running: stopped after ${tally.sent} delivered`);
          return;
        }
        if (users.length < BATCH_SIZE) break;
        if (broadcastsStopping()) return;
      }

      // Aucune livraison réussie sur au moins un échec : la publication a ÉCHOUÉ
      // (même règle que `BroadcastSenderJob`, audit 2026-10-04).
      const allFailed = tally.failed > 0 && tally.sent === 0;
      await this.close(lock, tally, allFailed ? `All ${tally.failed} in-app deliveries failed` : null);
      logger.info(`In-app broadcast ${broadcastId} completed: ${tally.sent} delivered, ${tally.failed} failed`);
    } catch (error) {
      const cause = messageOf(error);
      if (tally === null) {
        // Sans compte lu, un verdict effacerait celui de la base : `takeOverInterruptedBroadcasts` reprend la publication plus tard.
        logger.error(`In-app broadcast ${broadcastId} unreadable, left for the next sweep: ${cause}`);
        return;
      }
      logger.error(`In-app broadcast job ${broadcastId} crashed after ${tally.sent} delivered: ${cause}`);
      await this.close(lock, { sent: tally.sent, failed: Math.max(1, tally.failed) }, tally.sent === 0 ? cause : stoppedInAppMessage({ sent: tally.sent, cause }))
        .catch((failure: unknown) => logger.error(`In-app broadcast ${broadcastId} could not be closed: ${messageOf(failure)}`));
    }
  }

  /** Ceux de la page à qui cette annonce a déjà été remise, avant une interruption. */
  private async alreadyReached(broadcast: Broadcast, users: readonly Recipient[]): Promise<ReadonlySet<string>> {
    const rows = await this.prisma.notification.findMany({
      where: { id: { in: users.map((user) => this.notificationId(broadcast, user)) } },
      select: { userId: true },
    });
    return new Set(rows.map((row) => row.userId));
  }

  private notificationId(broadcast: Broadcast, user: Recipient): string {
    return inAppNotificationId({ broadcastId: broadcast.id, publishedAt: broadcast.inAppSentAt, userId: user.id });
  }

  private async deliverTo(broadcast: Broadcast, user: Recipient): Promise<Outcome> {
    // Deux rôles distincts pour la langue :
    //  - CADRAGE (`lang` de la notification) = le rang le plus haut RENSEIGNÉ ;
    //  - CONTENU (titre/corps) = la DESCENTE ORDONNÉE du Prisme, servie par
    //    `localizedBroadcastText` (SSOT `resolvePrismTranslation`). Les clés
    //    de `translatedSubjects`/`translatedBodies` et les rangs du lecteur y
    //    sont canonicalisées ensemble : un `'pt-BR'` atteint la traduction
    //    `pt`, et un rang 1 sans traduction laisse gagner un rang inférieur.
    const preferredLanguages = recipientLanguages(user);
    const localized = (translated: unknown, original: string) =>
      localizedBroadcastText({ translated: translated as Record<string, string> | null, sourceLanguage: broadcast.sourceLanguage, original, preferredLanguages });
    try {
      const created = await this.notifications.createSystemNotification({
        id: this.notificationId(broadcast, user),
        recipientUserId: user.id,
        title: localized(broadcast.translatedSubjects, broadcast.subject),
        content: localized(broadcast.translatedBodies, broadcast.body),
        systemType: 'announcement',
        priority: 'normal',
        lang: recipientLanguage(user, 'en'),
      });
      return created === null ? 'muted' : 'sent';
    } catch (error) {
      logger.warn(`In-app broadcast ${broadcast.id} failed for user ${user.id}: ${messageOf(error)}`);
      return 'failed';
    }
  }

  /**
   * Clôt la publication. Un échec se dit dans le statut tant que l'e-mail n'est
   * pas parti (`READY`) ; ensuite le statut raconte l'e-mail, et l'échec tient
   * dans les compteurs et le message.
   */
  private async close(lock: Lock, tally: Tally, failure: string | null): Promise<void> {
    const closed = {
      inAppSentCount: tally.sent,
      inAppFailedCount: tally.failed,
      inAppCompletedAt: new Date(),
      ...(failure === null ? {} : { errorMessage: failure }),
    };
    if (failure !== null && (await writeBroadcast(this.prisma, { ...lock, status: 'READY' }, { ...closed, status: 'FAILED' }))) return;
    await writeBroadcast(this.prisma, lock, closed);
  }
}
