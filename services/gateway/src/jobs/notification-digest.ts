/**
 * Notification Digest Job
 * Sends a daily re-engagement email at 18h UTC to users with unread
 * notifications. The email is a teaser (counts only — no actor/content) whose
 * single CTA is a one-click magic-login link (MagicLinkService) deep-linking
 * into the most-recent conversation. Marks processed notifications with
 * delivery.emailSent = true. An address nobody has proven gets no digest.
 *
 * Un compte à la fois, par identifiant : la mémoire suit une page de notifications, jamais leur total.
 *
 * AU PLUS UN PAR PERSONNE ET PAR JOUR (#26478). Les notifications se marquent AVANT l'envoi : un arrêt ou une panne
 * pendant l'envoi laisse un doute, et le doute n'écrit pas deux fois. Un refus du fournisseur les remet à annoncer.
 *
 * LE JOUR SE FAIT UNE FOIS. Il se réserve dans le magasin partagé (`digest:<jour>`) pour quinze minutes, renouvelées
 * tant que l'envoi avance. Un processus arrêté rend la réservation, un processus tué la laisse expirer : le suivant
 * reprend, et ceux déjà écrits aujourd'hui sont passés. Un magasin muet ne donne pas la réservation : on réessaie.
 */

import { PrismaClient } from '@meeshy/shared/prisma/client';
import { EmailService, NotificationDigestEmailData } from '../services/EmailService';
import { MagicLinkService } from '../services/MagicLinkService';
import { sameEmailAddress, undeliverableSeedEmails } from '../services/seed-accounts';
import { isPushOnlyNotificationType } from '../services/notifications/push-only-types';
import { visibleNotificationsWhere } from '../services/notifications/visibleNotificationsWhere';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../utils/recipient-language';
import { enhancedLogger } from '../utils/logger-enhanced';
import { guardedInterval } from '../utils/guarded-timer';
import { EMAIL_LINK_PATHS, emailSecretLink } from '../utils/email-secret-link';
import { getCacheStore, type CacheStore } from '../services/CacheStore';
import { mergeNotificationDelivery } from './notification-delivery';

const logger = enhancedLogger.child({ module: 'NotificationDigestJob' });

const TARGET_HOUR_UTC = 18;
const BATCH_SIZE = 50;
const BATCH_DELAY_MS = 1000;
const ACCOUNTS_PER_PAGE = 200;
const NOTIFICATIONS_PER_PAGE = 100;

export const DIGEST_CHECK_MS = 5 * 60 * 1000;
export const DIGEST_LEASE_SECONDS = 15 * 60;
const LEASE_RENEW_MS = 60 * 1000;
/** Plus qu'un jour, pour couvrir le jour entier ; borné, pour que le magasin ne garde pas l'historique. */
const DIGEST_DONE_TTL_SECONDS = 36 * 60 * 60;

export type DigestClaims = Pick<CacheStore, 'setnxStrict' | 'set' | 'del'>;

const claimKeyOf = (day: string): string => `digest:${day}`;
const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

type PendingNotification = { context?: unknown };

function conversationIdOf(n: PendingNotification): string | null {
  const ctx = n.context as { conversationId?: unknown } | null;
  const id = ctx?.conversationId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/** Internal deep-link path: most-recent notification's conversation, else list. */
function resolveDeepLinkPath(pending: readonly PendingNotification[]): string {
  const convId = pending.map(conversationIdOf).find((id): id is string => id !== null);
  return convId ? `/conversations/${convId}` : '/conversations';
}

/**
 * Build the CTA URL. With a token, target the magic-link validate page (reads
 * `token`, clamps `returnUrl` to an internal path — open-redirect safe).
 * Without one (issuance failure), use the plain in-app deep-link: the
 * validate page treats a missing token as a hard error, so we must NOT send the
 * user there tokenless — landing directly on the destination lets the normal
 * auth flow take over while preserving the target.
 */
function buildMagicUrl(frontendUrl: string, returnPath: string, token: string | null): string {
  if (!token) {
    return `${frontendUrl}${returnPath}`;
  }
  return emailSecretLink({ base: frontendUrl, path: EMAIL_LINK_PATHS.magicLink, secret: { token }, query: { returnUrl: returnPath } });
}

const isSeedAddress = (email: string): boolean => undeliverableSeedEmails().some((seed) => sameEmailAddress(seed, email));

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

interface DeliveryField {
  emailSent?: boolean;
  emailSentAt?: string | null;
  pushSent?: boolean;
}

type DigestCandidate = PendingNotification & { readonly id: string; readonly type: string; readonly delivery: unknown };

const isToAnnounce = ({ delivery, type }: DigestCandidate): boolean =>
  !(delivery as DeliveryField | null)?.emailSent && !isPushOnlyNotificationType(type);

const wasEmailedOn = (day: string, { delivery }: DigestCandidate): boolean => {
  const { emailSent, emailSentAt } = (delivery ?? {}) as DeliveryField;
  return emailSent === true && typeof emailSentAt === 'string' && emailSentAt.startsWith(day);
};

/** `nothing` : rien à annoncer, aucun envoi tenté. */
type AccountOutcome = 'sent' | 'failed' | 'nothing';

export class NotificationDigestJob {
  private intervalId: NodeJS.Timeout | null = null;

  private lastRunDay: string | null = null;

  private running = false;

  private stopping = false;

  private leaseRenewedAt = 0;

  constructor(
    private prisma: PrismaClient,
    private emailService: EmailService,
    private magicLinkService: MagicLinkService,
    private readonly claimsOverride?: DigestClaims,
  ) {}

  private claims(): DigestClaims {
    return this.claimsOverride ?? getCacheStore();
  }

  start(): void {
    if (this.intervalId) {
      logger.warn('[NotificationDigestJob] Job already running');
      return;
    }

    logger.info(`[NotificationDigestJob] Starting — once a day after ${TARGET_HOUR_UTC}:00 UTC`);
    this.stopping = false;
    this.intervalId = guardedInterval({ name: 'notification-digest', everyMs: DIGEST_CHECK_MS, logger, run: () => {
      this.runIfDue().catch(/* istanbul ignore next -- runIfDue() never rejects */ (err) => logger.error('[NotificationDigestJob] Check failed', err));
    } });
    this.intervalId.unref?.();
  }

  stop(): void {
    this.stopping = true;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    logger.info('[NotificationDigestJob] Stopped');
  }

  /** Le résumé, sans regarder l'heure ni la réservation du jour. */
  async runNow(): Promise<void> {
    this.stopping = false;
    await this.doWork(dayOf(new Date()));
  }

  /** Fait le résumé du jour si l'heure est passée et que personne ne l'a fait. `true` quand il a été mené à bout ici. */
  async runIfDue(now: Date = new Date()): Promise<boolean> {
    const day = dayOf(now);
    if (now.getUTCHours() < TARGET_HOUR_UTC || this.lastRunDay === day || this.running) return false;
    this.running = true;
    try {
      if (!(await this.claim(day))) return false;
      const done = await this.doWork(day, () => this.renewClaim(day));
      if (!done) {
        await this.claims().del(claimKeyOf(day));
        return false;
      }
      this.lastRunDay = day;
      await this.claims().set(claimKeyOf(day), 'done', DIGEST_DONE_TTL_SECONDS);
      return true;
    } catch (err) {
      logger.error('[NotificationDigestJob] Day claim not settled, it expires by itself', err);
      return false;
    } finally {
      this.running = false;
    }
  }

  private async claim(day: string): Promise<boolean> {
    try {
      this.leaseRenewedAt = Date.now();
      return await this.claims().setnxStrict(claimKeyOf(day), 'running', DIGEST_LEASE_SECONDS);
    } catch (err) {
      logger.warn('[NotificationDigestJob] Day claim unavailable, retrying at the next check', err);
      return false;
    }
  }

  private async renewClaim(day: string): Promise<void> {
    if (Date.now() - this.leaseRenewedAt < LEASE_RENEW_MS) return;
    this.leaseRenewedAt = Date.now();
    await this.claims().set(claimKeyOf(day), 'running', DIGEST_LEASE_SECONDS);
  }

  /** Parcourt les comptes actifs. `true` quand il n'en reste plus, `false` sur un arrêt demandé ou une base illisible. */
  private async doWork(day: string, renew: () => Promise<void> = async () => undefined): Promise<boolean> {
    let emailsSent = 0;
    let attempts = 0;
    let lastId: string | null = null;
    try {
      logger.info('[NotificationDigestJob] Starting digest run...');
      for (;;) {
        const accounts: ReadonlyArray<{ id: string }> = await this.prisma.user.findMany({
          where: { isActive: true, ...(lastId === null ? {} : { id: { gt: lastId } }) },
          select: { id: true },
          orderBy: { id: 'asc' },
          take: ACCOUNTS_PER_PAGE,
        });

        for (const { id } of accounts) {
          if (this.stopping) {
            logger.info(`[NotificationDigestJob] Stopped on the way — ${emailsSent} emails sent, the rest is left to the next process`);
            return false;
          }
          await renew();
          const outcome = await this.processAccount(id, day);
          if (outcome === 'nothing') continue;
          if (outcome === 'sent') emailsSent += 1;
          attempts += 1;
          if (attempts % BATCH_SIZE === 0) await sleep(BATCH_DELAY_MS);
        }

        if (accounts.length < ACCOUNTS_PER_PAGE) break;
        lastId = accounts[accounts.length - 1].id;
      }
      logger.info(`[NotificationDigestJob] Done — ${emailsSent} emails sent, ${attempts - emailsSent} failed`);
      return true;
    } catch (err) {
      logger.error('[NotificationDigestJob] Fatal error during digest run:', err);
      return false;
    }
  }

  private async processAccount(userId: string, day: string): Promise<AccountOutcome> {
    try {
      return await this.processUser(userId, day);
    } catch (err) {
      logger.error(`[NotificationDigestJob] Error processing user ${userId}:`, err);
      return 'failed';
    }
  }

  private async unreadPage(userId: string, after?: string): Promise<readonly DigestCandidate[]> {
    return this.prisma.notification.findMany({
      where: visibleNotificationsWhere({ userId, unreadOnly: true }),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, type: true, context: true, delivery: true },
      take: NOTIFICATIONS_PER_PAGE,
      ...(after === undefined ? {} : { cursor: { id: after }, skip: 1 }),
    });
  }

  /**
   * Tout ce qui reste à annoncer à ce compte, depuis sa première page. S'arrête à la première page qui n'apporte rien :
   * plus loin, les résumés précédents sont déjà passés.
   */
  private async allPending(userId: string, first: readonly DigestCandidate[]): Promise<readonly DigestCandidate[]> {
    const pending: DigestCandidate[] = [];
    let page = first;
    for (;;) {
      const fresh = page.filter(isToAnnounce);
      pending.push(...fresh);
      if (fresh.length === 0 || page.length < NOTIFICATIONS_PER_PAGE) return pending;
      page = await this.unreadPage(userId, page[page.length - 1].id);
    }
  }

  private async processUser(userId: string, day: string): Promise<AccountOutcome> {
    const firstPage = await this.unreadPage(userId);
    if (!firstPage.some(isToAnnounce) || firstPage.some((n) => wasEmailedOn(day, n))) return 'nothing';

    // Check user preferences — source unique : UserPreferences.notification (JSON)
    const prefs = await this.prisma.userPreferences.findFirst({
      where: { userId },
      select: { notification: true },
    });

    const notifPrefs = prefs?.notification as Record<string, unknown> | null;
    if (notifPrefs?.emailEnabled === false) return 'nothing';

    // Get user info
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, displayName: true, username: true, isActive: true, emailVerifiedAt: true, ...RECIPIENT_LANG_SELECT },
    });

    // Never re-engage a deactivated/banned account (don't email it, don't mint a token).
    if (!user?.email || !user.isActive) return 'nothing';
    // Une adresse jamais prouvée est refusée à l'envoi, et un compte de démarrage n'a pas de boîte : ni jeton, ni marque.
    if (!user.emailVerifiedAt || isSeedAddress(user.email)) return 'nothing';

    const pending = await this.allPending(userId, firstPage);
    const frontendUrl = process.env.FRONTEND_URL || 'https://meeshy.me';
    const lang = recipientLanguage(user, 'en');

    // Deep-link target: most-recent notification's conversation (notifications
    // are ordered desc), else the conversations list.
    const returnPath = resolveDeepLinkPath(pending);

    // One-click magic-login token (reuses MagicLinkService — single source of
    // truth). On failure we still send, falling back to a plain (unauthenticated)
    // deep-link rather than dropping the re-engagement email entirely.
    const token = await this.magicLinkService.issueLoginTokenForUser(userId);

    const digestData: NotificationDigestEmailData = {
      to: user.email,
      name: user.displayName || user.username || 'there',
      language: lang,
      unreadCount: pending.length,
      magicUrl: buildMagicUrl(frontendUrl, returnPath, token),
      settingsUrl: `${frontendUrl}/settings#notifications`,
    };

    const ids = pending.map(({ id }) => id);
    await mergeNotificationDelivery(this.prisma, ids, { emailSent: true, emailSentAt: new Date().toISOString() });
    const result = await this.emailService.sendNotificationDigestEmail(digestData);
    if (result.success) return 'sent';

    logger.warn(`[NotificationDigestJob] Failed to send digest to user ${userId}: ${result.error}`);
    await mergeNotificationDelivery(this.prisma, ids, { emailSent: false, emailSentAt: null });
    return 'failed';
  }
}
