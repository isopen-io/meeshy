import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import type { NotificationService } from '../services/notifications/NotificationService';
import { mapFanOut } from '../services/notifications/notificationFanOutBudget';
import { enhancedLogger } from '../utils/logger-enhanced';
import { stoppedInAppMessage } from './broadcast-lifecycle';
import { readAgain, recipientPage } from './broadcast-paging';
import { buildBroadcastRecipientFilter, localizedBroadcastText, type BroadcastTargeting } from './broadcast-recipients';
import {
  RECIPIENT_LANG_SELECT,
  recipientLanguage,
  recipientLanguages,
  type RecipientLanguagePrefs,
} from '../utils/recipient-language';

const logger = enhancedLogger.child({ module: 'BroadcastInAppSenderJob' });

/** Les traductions sont prêtes. `SENDING` : l'e-mail est parti entre la réservation et la lecture. */
const SENDABLE_STATUSES: ReadonlySet<string> = new Set(['READY', 'SENDING', 'SENT']);
const BATCH_SIZE = 100;

type InAppNotifier = Pick<NotificationService, 'createSystemNotification'>;
type Broadcast = NonNullable<Awaited<ReturnType<PrismaClient['adminBroadcast']['findUnique']>>>;
type Recipient = { readonly id: string } & RecipientLanguagePrefs;
type Tally = { readonly sent: number; readonly failed: number };
type Outcome = 'sent' | 'failed' | 'muted';

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'Unknown error');

/**
 * Canal IN-APP d'une diffusion admin : une notification système « annonce »
 * par compte ciblé, dans la langue du destinataire, livrée par
 * `NotificationService.createSystemNotification` — donc `notification:new`
 * (toast web/iOS), compteurs, push APNs/FCM, sans rien réinventer.
 *
 * Indépendant du canal e-mail (`BroadcastSenderJob`) : il s'accumule sur une
 * diffusion déjà envoyée (`SENT`) et n'écrit jamais par-dessus un e-mail en
 * cours ou parti. Une publication close entre-temps, ou relancée, l'arrête.
 */
export class BroadcastInAppSenderJob {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly notifications: InAppNotifier,
    private readonly options: { readonly retryDelaysMs?: readonly number[] } = {},
  ) {}

  async execute(broadcastId: string): Promise<void> {
    let tally: Tally = { sent: 0, failed: 0 };
    let run: Prisma.AdminBroadcastWhereInput = { id: broadcastId };
    try {
      const broadcast = await this.prisma.adminBroadcast.findUnique({ where: { id: broadcastId } });
      if (!broadcast || !SENDABLE_STATUSES.has(broadcast.status)) {
        logger.error(`Broadcast ${broadcastId} not found or translations not ready (status=${broadcast?.status ?? 'none'})`);
        return;
      }
      run = { id: broadcastId, inAppSentAt: broadcast.inAppSentAt, inAppCompletedAt: null };

      const filter = await buildBroadcastRecipientFilter(this.prisma, (broadcast.targeting ?? {}) as BroadcastTargeting);
      for (let after: string | null = null; ; ) {
        const page = recipientPage(filter, { after, size: BATCH_SIZE });
        const users = await readAgain(() => this.prisma.user.findMany({ ...page, select: { id: true, ...RECIPIENT_LANG_SELECT } }), this.options.retryDelaysMs);
        const outcomes = await mapFanOut(users, (user) => this.deliverTo(broadcast, user));
        tally = {
          sent: tally.sent + outcomes.filter((outcome) => outcome === 'sent').length,
          failed: tally.failed + outcomes.filter((outcome) => outcome === 'failed').length,
        };
        if (!(await this.record(run, { inAppSentCount: tally.sent, inAppFailedCount: tally.failed }))) {
          logger.error(`In-app broadcast ${broadcastId} is no longer running: stopped after ${tally.sent} delivered`);
          return;
        }
        if (users.length < BATCH_SIZE) break;
        after = users[users.length - 1].id;
      }

      // Aucune livraison réussie sur au moins un échec : la publication a ÉCHOUÉ
      // (même règle que `BroadcastSenderJob`, audit 2026-10-04).
      const allFailed = tally.failed > 0 && tally.sent === 0;
      await this.close(run, tally, allFailed ? `All ${tally.failed} in-app deliveries failed` : null);
      logger.info(`In-app broadcast ${broadcastId} completed: ${tally.sent} delivered, ${tally.failed} failed`);
    } catch (error) {
      const cause = messageOf(error);
      logger.error(`In-app broadcast job ${broadcastId} crashed after ${tally.sent} delivered: ${cause}`);
      await this.close(run, { sent: tally.sent, failed: Math.max(1, tally.failed) }, tally.sent === 0 ? cause : stoppedInAppMessage({ sent: tally.sent, cause }))
        .catch((failure: unknown) => logger.error(`In-app broadcast ${broadcastId} could not be closed: ${messageOf(failure)}`));
    }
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
  private async close(run: Prisma.AdminBroadcastWhereInput, tally: Tally, failure: string | null): Promise<void> {
    const closed: Prisma.AdminBroadcastUpdateManyMutationInput = {
      inAppSentCount: tally.sent,
      inAppFailedCount: tally.failed,
      inAppCompletedAt: new Date(),
      ...(failure === null ? {} : { errorMessage: failure }),
    };
    if (failure !== null && (await this.record({ ...run, status: 'READY' }, { ...closed, status: 'FAILED' }))) return;
    await this.record(run, closed);
  }

  private async record(where: Prisma.AdminBroadcastWhereInput, data: Prisma.AdminBroadcastUpdateManyMutationInput): Promise<boolean> {
    const { count } = await this.prisma.adminBroadcast.updateMany({ where, data });
    return count > 0;
  }
}
