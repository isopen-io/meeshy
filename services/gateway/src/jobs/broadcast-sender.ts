import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import type { EmailService } from '../services/EmailService';
import { enhancedLogger } from '../utils/logger-enhanced';
import { buildBroadcastRecipientFilter, emailChannelRecipientConstraint, localizedBroadcastText, type BroadcastTargeting } from './broadcast-recipients';
import { stoppedEmailMessage } from './broadcast-lifecycle';
import { pause, readAgain, recipientPage } from './broadcast-paging';
import { RECIPIENT_LANG_SELECT, recipientLanguage, recipientLanguages } from '../utils/recipient-language';

const logger = enhancedLogger.child({ module: 'BroadcastSenderJob' });

const BATCH_SIZE = 50;
const BATCH_DELAY_MS = 1000;

const RECIPIENT_SELECT = { id: true, email: true, displayName: true, username: true, ...RECIPIENT_LANG_SELECT } as const;

type Recipient = Prisma.UserGetPayload<{ select: typeof RECIPIENT_SELECT }>;
type Broadcast = NonNullable<Awaited<ReturnType<PrismaClient['adminBroadcast']['findUnique']>>>;
type Tally = { readonly sent: number; readonly failed: number };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'Unknown error');

/**
 * Canal E-MAIL d'une diffusion admin. Chaque destinataire est tenté UNE fois :
 * ni reprise, ni nouvel essai, parce qu'un e-mail dont on ignore le sort est
 * peut-être arrivé. Toute écriture exige le statut `SENDING` : une diffusion
 * close entre-temps (`closeInterruptedBroadcasts`) ou supprimée arrête l'envoi.
 */
export class BroadcastSenderJob {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly emailService: Pick<EmailService, 'sendBroadcastEmail'>,
    private readonly options: { readonly batchDelayMs?: number; readonly retryDelaysMs?: readonly number[] } = {},
  ) {}

  async execute(broadcastId: string): Promise<void> {
    let tally: Tally = { sent: 0, failed: 0 };
    let total = 0;
    try {
      const broadcast = await this.prisma.adminBroadcast.findUnique({ where: { id: broadcastId } });
      if (!broadcast || broadcast.status !== 'SENDING') {
        logger.error(`Broadcast ${broadcastId} not found or not in SENDING status`);
        return;
      }

      const filter = await this.buildRecipientFilter((broadcast.targeting ?? {}) as BroadcastTargeting);
      total = await this.prisma.user.count({ where: filter });
      if (!(await this.record(broadcastId, { totalRecipients: total }))) return;

      for (let after: string | null = null; ; ) {
        const page = recipientPage(filter, { after, size: BATCH_SIZE });
        const users = await readAgain(() => this.prisma.user.findMany({ ...page, select: RECIPIENT_SELECT }), this.options.retryDelaysMs);
        const optedOut = await readAgain(() => this.optedOutAmong(users), this.options.retryDelaysMs);
        for (const user of users) {
          if (optedOut.has(user.id)) continue;
          const sent = await this.sendTo(broadcast, user);
          tally = { sent: tally.sent + (sent ? 1 : 0), failed: tally.failed + (sent ? 0 : 1) };
          if (!(await this.recordProgress(broadcastId, tally))) {
            logger.error(`Broadcast ${broadcastId} is no longer SENDING: stopped after ${tally.sent} sent, ${tally.failed} failed`);
            return;
          }
        }
        if (users.length < BATCH_SIZE) break;
        after = users[users.length - 1].id;
        await pause(this.options.batchDelayMs ?? BATCH_DELAY_MS);
      }

      await this.complete(broadcastId, tally);
      logger.info(`Broadcast ${broadcastId} completed: ${tally.sent} sent, ${tally.failed} failed`);
    } catch (error) {
      await this.fail(broadcastId, { tally, total, cause: messageOf(error) });
    }
  }

  /** Les désabonnés de la page. Illisible après réessais, elle arrête l'envoi : au doute, on n'écrit pas. */
  private async optedOutAmong(users: readonly Recipient[]): Promise<ReadonlySet<string>> {
    const rows = await this.prisma.userPreferences.findMany({
      where: { userId: { in: users.map((user) => user.id) } },
      select: { userId: true, notification: true },
    });
    return new Set(rows.filter((row) => (row.notification as { readonly emailEnabled?: unknown } | null)?.emailEnabled === false).map((row) => row.userId));
  }

  private async sendTo(broadcast: Broadcast, user: Recipient): Promise<boolean> {
    // Deux rôles distincts pour la langue, comme le canal IN-APP :
    //  - CADRAGE (`language` de l'e-mail) = le rang le plus haut RENSEIGNÉ ;
    //  - CONTENU (sujet/corps) = la DESCENTE ORDONNÉE du Prisme.
    // Les deux voix d'une diffusion ne peuvent pas élire des langues
    // différentes pour un même destinataire : `localizedBroadcastText`
    // route par la même SSOT (`resolvePrismTranslation`).
    const preferredLanguages = recipientLanguages(user);
    const localized = (translated: unknown, original: string) =>
      localizedBroadcastText({
        translated: (translated ?? {}) as Record<string, string>,
        sourceLanguage: broadcast.sourceLanguage,
        original,
        preferredLanguages,
      });
    try {
      const result = await this.emailService.sendBroadcastEmail({
        to: user.email,
        recipientName: user.displayName || user.username || 'User',
        subject: localized(broadcast.translatedSubjects, broadcast.subject),
        body: localized(broadcast.translatedBodies, broadcast.body),
        language: recipientLanguage(user, 'en'),
        unsubscribeUrl: `${process.env.FRONTEND_URL || 'https://meeshy.me'}/settings/notifications`,
      });
      if (!result.success) logger.warn(`Failed to send broadcast ${broadcast.id} to user ${user.id}: ${result.error}`);
      return result.success;
    } catch (error) {
      logger.error(`Exception sending broadcast ${broadcast.id} to user ${user.id}: ${messageOf(error)}`);
      return false;
    }
  }

  private async complete(broadcastId: string, tally: Tally): Promise<void> {
    const allFailed = tally.failed > 0 && tally.sent === 0;
    await readAgain(() => this.record(broadcastId, {
      status: allFailed ? 'FAILED' : 'SENT',
      sentCount: tally.sent,
      failedCount: tally.failed,
      completedAt: new Date(),
      ...(allFailed ? { errorMessage: `All ${tally.failed} emails failed` } : {}),
    }), this.options.retryDelaysMs);
  }

  private async fail(broadcastId: string, stop: { readonly tally: Tally; readonly total: number; readonly cause: string }): Promise<void> {
    const { sent, failed } = stop.tally;
    logger.error(`Broadcast job ${broadcastId} crashed after ${sent} sent, ${failed} failed: ${stop.cause}`);
    await this.record(broadcastId, {
      status: 'FAILED',
      sentCount: sent,
      failedCount: failed,
      errorMessage: sent + failed === 0 ? stop.cause : stoppedEmailMessage({ sent, failed, total: stop.total, cause: stop.cause }),
      completedAt: new Date(),
      // Base injoignable : `closeInterruptedBroadcasts` clôt la diffusion plus tard.
    }).catch((error: unknown) => logger.error(`Broadcast ${broadcastId} could not be marked FAILED: ${messageOf(error)}`));
  }

  /** Écrit l'état d'une diffusion encore en cours d'envoi ; `false` si elle ne l'est plus. */
  private async record(broadcastId: string, data: Prisma.AdminBroadcastUpdateManyMutationInput): Promise<boolean> {
    const { count } = await this.prisma.adminBroadcast.updateMany({ where: { id: broadcastId, status: 'SENDING' }, data });
    return count === 1;
  }

  /** Une progression que la base refuse un instant n'arrête pas l'envoi : la suivante porte le même compte. */
  private async recordProgress(broadcastId: string, tally: Tally): Promise<boolean> {
    try {
      return await this.record(broadcastId, { sentCount: tally.sent, failedCount: tally.failed });
    } catch (error) {
      logger.warn(`Broadcast ${broadcastId} progress not written: ${messageOf(error)}`);
      return true;
    }
  }

  /**
   * Ciblage commun (`buildBroadcastRecipientFilter`) + contrainte du CANAL
   * (`emailChannelRecipientConstraint`) : une adresse vérifiée, et jamais une
   * adresse de bootstrap — vérifiée d'office précisément parce qu'elle ne
   * reçoit rien (#6581).
   */
  private async buildRecipientFilter(targeting: BroadcastTargeting): Promise<Prisma.UserWhereInput> {
    return {
      ...(await buildBroadcastRecipientFilter(this.prisma, targeting)),
      ...emailChannelRecipientConstraint(),
    };
  }
}
