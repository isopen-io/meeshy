import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import type { EmailService } from '../services/EmailService';
import { enhancedLogger } from '../utils/logger-enhanced';
import { buildBroadcastRecipientFilter, emailChannelRecipientConstraint, localizedBroadcastText, type BroadcastTargeting } from './broadcast-recipients';
import { stoppedEmailMessage } from './broadcast-lifecycle';
import { pause, readAgain, recipientPage } from './broadcast-paging';
import { objectId, readProgress, writeBroadcast } from './broadcast-progress';
import { broadcastsStopping, followBroadcast } from './broadcast-running';
import { RECIPIENT_LANG_SELECT, recipientLanguage, recipientLanguages } from '../utils/recipient-language';

const logger = enhancedLogger.child({ module: 'BroadcastSenderJob' });

const BATCH_SIZE = 50;
const BATCH_DELAY_MS = 1000;

const RECIPIENT_SELECT = { id: true, email: true, displayName: true, username: true, ...RECIPIENT_LANG_SELECT } as const;

type Recipient = Prisma.UserGetPayload<{ select: typeof RECIPIENT_SELECT }>;
type Broadcast = NonNullable<Awaited<ReturnType<PrismaClient['adminBroadcast']['findUnique']>>>;
type Tally = { readonly sent: number; readonly failed: number };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'Unknown error');

/** Le statut `SENDING`, tenu par cet envoi : une diffusion close, supprimée ou reprise ailleurs l'arrête. */
type Lock = Readonly<Record<string, unknown>>;

/**
 * Canal E-MAIL d'une diffusion admin. Chaque destinataire est tenté UNE fois :
 * son nom s'écrit AVANT son e-mail (`emailAttemptId`), donc une reprise repart
 * après lui. Un e-mail dont on ignore le sort est peut-être arrivé : il ne
 * repart pas, et l'état de la diffusion le dit.
 */
export class BroadcastSenderJob {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly emailService: Pick<EmailService, 'sendBroadcastEmail'>,
    private readonly options: { readonly batchDelayMs?: number; readonly retryDelaysMs?: readonly number[] } = {},
  ) {}

  /** `runId` : le jeton que la réservation a rendu ; l'envoi s'arrête dès qu'un autre le remplace. */
  execute(broadcastId: string, runId?: string): Promise<void> {
    return followBroadcast(this.send(broadcastId, runId));
  }

  private async send(broadcastId: string, runId: string | undefined): Promise<void> {
    const lock: Lock = { _id: objectId(broadcastId), status: 'SENDING', ...(runId === undefined ? {} : { emailRunId: runId }) };
    const again = <T>(read: () => Promise<T>): Promise<T> => readAgain(read, this.options.retryDelaysMs);
    let tally: Tally | null = null;
    let total = 0;
    try {
      const broadcast = await again(() => this.prisma.adminBroadcast.findUnique({ where: { id: broadcastId } }));
      if (!broadcast || broadcast.status !== 'SENDING') {
        logger.error(`Broadcast ${broadcastId} not found or not in SENDING status`);
        return;
      }
      tally = { sent: broadcast.sentCount, failed: broadcast.failedCount };
      total = broadcast.totalRecipients;
      const { emailAttemptId } = await again(() => readProgress(this.prisma, broadcastId));
      const filter = await again(() => this.buildRecipientFilter((broadcast.targeting ?? {}) as BroadcastTargeting));
      if (emailAttemptId === null) total = await again(() => this.prisma.user.count({ where: filter }));
      if (!(await again(() => writeBroadcast(this.prisma, lock, { totalRecipients: total })))) return;

      for (let after = emailAttemptId; ; ) {
        const page = recipientPage(filter, { after, size: BATCH_SIZE });
        const users = await readAgain(() => this.prisma.user.findMany({ ...page, select: RECIPIENT_SELECT }), this.options.retryDelaysMs);
        const optedOut = await again(() => this.optedOutAmong(users));
        for (const user of users) {
          if (optedOut.has(user.id)) continue;
          if (broadcastsStopping() || !(await this.announce(lock, user))) {
            logger.warn(`Broadcast ${broadcastId} stopped after ${tally.sent} sent, ${tally.failed} failed: the gateway is closing, or no longer holds it`);
            return;
          }
          const sent = await this.sendTo(broadcast, user);
          tally = { sent: tally.sent + (sent ? 1 : 0), failed: tally.failed + (sent ? 0 : 1) };
          await this.recordProgress(lock, user, tally);
        }
        if (users.length < BATCH_SIZE) break;
        after = users[users.length - 1].id;
        await pause(this.options.batchDelayMs ?? BATCH_DELAY_MS);
      }

      await this.complete(lock, tally);
      logger.info(`Broadcast ${broadcastId} completed: ${tally.sent} sent, ${tally.failed} failed`);
    } catch (error) {
      if (tally === null) {
        // Sans compte lu, un verdict effacerait celui de la base : `takeOverInterruptedBroadcasts` reprend l'envoi plus tard.
        logger.error(`Broadcast ${broadcastId} unreadable, left for the next sweep: ${messageOf(error)}`);
        return;
      }
      await this.fail(broadcastId, { lock, tally, total, cause: messageOf(error) });
    }
  }

  /** Écrit qui va recevoir l'e-mail, AVANT de l'envoyer ; `false` si cet envoi ne tient plus la diffusion. */
  private announce(lock: Lock, user: Recipient): Promise<boolean> {
    return readAgain(() => writeBroadcast(this.prisma, lock, { emailAttemptId: objectId(user.id) }), this.options.retryDelaysMs);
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

  private async complete(lock: Lock, tally: Tally): Promise<void> {
    const allFailed = tally.failed > 0 && tally.sent === 0;
    await readAgain(() => writeBroadcast(this.prisma, lock, {
      status: allFailed ? 'FAILED' : 'SENT',
      sentCount: tally.sent,
      failedCount: tally.failed,
      completedAt: new Date(),
      ...(allFailed ? { errorMessage: `All ${tally.failed} emails failed` } : {}),
    }), this.options.retryDelaysMs);
  }

  private async fail(broadcastId: string, stop: { readonly lock: Lock; readonly tally: Tally; readonly total: number; readonly cause: string }): Promise<void> {
    const { sent, failed } = stop.tally;
    logger.error(`Broadcast job ${broadcastId} crashed after ${sent} sent, ${failed} failed: ${stop.cause}`);
    await writeBroadcast(this.prisma, stop.lock, {
      status: 'FAILED',
      sentCount: sent,
      failedCount: failed,
      errorMessage: sent + failed === 0 ? stop.cause : stoppedEmailMessage({ sent, failed, total: stop.total, cause: stop.cause }),
      completedAt: new Date(),
      // Base injoignable : `takeOverInterruptedBroadcasts` reprend l'envoi plus tard.
    }).catch((error: unknown) => logger.error(`Broadcast ${broadcastId} could not be marked FAILED: ${messageOf(error)}`));
  }

  /** Une progression que la base refuse un instant n'arrête pas l'envoi : la suivante porte le même compte. */
  private async recordProgress(lock: Lock, user: Recipient, tally: Tally): Promise<void> {
    await writeBroadcast(this.prisma, lock, { emailCursorId: objectId(user.id), sentCount: tally.sent, failedCount: tally.failed })
      .catch((error: unknown) => logger.warn(`Broadcast progress not written: ${messageOf(error)}`));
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
