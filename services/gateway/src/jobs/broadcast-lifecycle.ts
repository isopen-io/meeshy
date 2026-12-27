import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { unsetOrNull } from '../utils/prisma-unset';
import { newRunId, objectId, readProgress, writeBroadcast, type BroadcastProgress, type ProgressDb } from './broadcast-progress';

type BroadcastDb = Pick<PrismaClient, 'adminBroadcast'>;
type Claim = { readonly broadcastId: string; readonly adminId: string; readonly now?: Date };

/**
 * Un envoi vivant écrit sa progression après chaque e-mail et chaque page de
 * notifications. Dix minutes sans une écriture : le processus qui l'envoyait
 * s'est arrêté (un e-mail attend au pire trente secondes ses fournisseurs).
 */
export const BROADCAST_SILENCE_MS = 10 * 60_000;
export const BROADCAST_SWEEP_EVERY_MS = 5 * 60_000;
const SWEEP_LIMIT = 100;

const silentSince = (now: Date): Date => new Date(now.getTime() - BROADCAST_SILENCE_MS);

const PREPARABLE_STATUSES = ['DRAFT', 'READY'];
export const isPreparable = (status: string): boolean => PREPARABLE_STATUSES.includes(status);

/** Enregistre une préparation et passe à `READY` ; `null` si l'envoi est parti entre-temps, sans rien écrire. */
export async function markReadyUnlessStarted(prisma: BroadcastDb, broadcastId: string, prepared: Prisma.AdminBroadcastUpdateInput) {
  try {
    return await prisma.adminBroadcast.update({
      where: { id: broadcastId, status: { in: PREPARABLE_STATUSES } },
      data: { ...prepared, status: 'READY' },
    });
  } catch (error) {
    if ((error as { readonly code?: unknown } | null)?.code === 'P2025') return null;
    throw error;
  }
}

/**
 * Réserve l'envoi par e-mail et rend le jeton de cet envoi ; `null` s'il est déjà
 * parti. La base désigne un seul gagnant, même entre deux passerelles.
 */
export async function claimEmailSend(prisma: ProgressDb, { broadcastId, adminId, now = new Date() }: Claim): Promise<string | null> {
  const emailRunId = newRunId();
  const claimed = await writeBroadcast(
    prisma,
    { _id: objectId(broadcastId), status: 'READY' },
    { status: 'SENDING', sentById: objectId(adminId), sentAt: now, emailRunId, emailAttemptId: null, emailCursorId: null },
    now,
  );
  return claimed ? emailRunId : null;
}

/**
 * Réserve la publication dans l'application : jamais lancée, terminée, ou partie
 * avant les reprises et sans signe de vie. Une publication qui sait reprendre
 * n'est pas recommencée : ceux qui l'ont reçue l'auraient deux fois.
 */
export async function claimInAppSend(prisma: ProgressDb, { broadcastId, adminId, now = new Date() }: Claim): Promise<string | null> {
  const inAppRunId = newRunId();
  const claimed = await writeBroadcast(
    prisma,
    {
      _id: objectId(broadcastId),
      status: { $in: ['READY', 'SENT'] },
      $or: [{ inAppSentAt: null }, { inAppCompletedAt: { $ne: null } }, { inAppRunId: null, updatedAt: { $lt: silentSince(now) } }],
    },
    { inAppSentById: objectId(adminId), inAppSentAt: now, inAppCompletedAt: null, inAppSentCount: 0, inAppFailedCount: 0, inAppRunId, inAppCursorId: null },
    now,
  );
  return claimed ? inAppRunId : null;
}

/** Ce que l'administrateur doit savoir d'un envoi arrêté en route : combien sont partis, et qu'il ne reprendra pas. */
export const stoppedEmailMessage = (p: { readonly sent: number; readonly failed: number; readonly total: number; readonly cause: string }): string =>
  `Sending stopped (${p.cause}): at least ${p.sent} of ${p.total} emails left, ${p.failed} failed. ` +
  'Some recipients got it, others did not. It is not resumed, so that nobody receives it twice.';

export const stoppedInAppMessage = (p: { readonly sent: number; readonly cause: string }): string =>
  `In-app publication stopped (${p.cause}): at least ${p.sent} notifications left, others did not.`;

/** L'e-mail en cours d'envoi au moment de l'arrêt : personne ne sait s'il est parti. */
const inDoubt = (progress: BroadcastProgress): boolean => progress.emailAttemptId !== null && progress.emailAttemptId !== progress.emailCursorId;

const RESUMED_IN_DOUBT = 'Sending resumed after the server restarted. One email was leaving at that moment: it may not have arrived, and it is not sent twice.';

export type ResumedSend = { readonly broadcastId: string; readonly channel: 'email' | 'inApp'; readonly runId: string };
export type TakeOver = { readonly closed: number; readonly resumed: readonly ResumedSend[] };

const SILENT_SELECT = {
  id: true, status: true, updatedAt: true, sentCount: true, failedCount: true, totalRecipients: true,
  inAppSentAt: true, inAppCompletedAt: true, inAppSentCount: true, inAppFailedCount: true,
} as const;
type SilentRow = Prisma.AdminBroadcastGetPayload<{ select: typeof SILENT_SELECT }>;

/** Ce que devient une diffusion silencieuse : chaque canal reprend sous un jeton neuf, ou se clôt s'il est parti avant les reprises. */
function verdictOn(row: SilentRow, progress: BroadcastProgress, now: Date) {
  const cause = 'the server restarted';
  const email = row.status === 'SENDING';
  const inApp = row.inAppSentAt != null && row.inAppCompletedAt == null;
  const [closeEmail, closeInApp] = [email && progress.emailRunId === null, inApp && progress.inAppRunId === null];
  const emailRun = email && !closeEmail ? newRunId() : null;
  const inAppRun = inApp && !closeInApp ? newRunId() : null;
  const messages = [
    ...(closeEmail ? [stoppedEmailMessage({ sent: row.sentCount, failed: row.failedCount, total: row.totalRecipients, cause })] : []),
    ...(closeInApp ? [stoppedInAppMessage({ sent: row.inAppSentCount, cause })] : []),
    ...(emailRun !== null && inDoubt(progress) ? [RESUMED_IN_DOUBT] : []),
  ];
  const set = {
    ...(closeEmail ? { status: 'FAILED', completedAt: now } : {}),
    ...(closeInApp ? { inAppCompletedAt: now, inAppFailedCount: Math.max(1, row.inAppFailedCount) } : {}),
    ...(emailRun === null ? {} : { emailRunId: emailRun }),
    ...(inAppRun === null ? {} : { inAppRunId: inAppRun }),
    ...(messages.length === 0 ? {} : { errorMessage: messages.join(' ') }),
  };
  const resumed: readonly ResumedSend[] = [
    ...(emailRun === null ? [] : [{ broadcastId: row.id, channel: 'email' as const, runId: emailRun }]),
    ...(inAppRun === null ? [] : [{ broadcastId: row.id, channel: 'inApp' as const, runId: inAppRun }]),
  ];
  return { set, resumed, closes: closeEmail || closeInApp };
}

/**
 * Reprend à son compte les diffusions dont l'envoi s'est arrêté avec le processus
 * qui le portait (#26478). La base en remet chacune à une seule passerelle, et le
 * nouveau jeton arrête l'ancien envoi s'il se réveille. Celles parties avant les
 * reprises se closent : personne ne sait qui les a déjà reçues.
 */
export async function takeOverInterruptedBroadcasts(prisma: ProgressDb, now: Date = new Date()): Promise<TakeOver> {
  const inAppRunning: Prisma.AdminBroadcastWhereInput = { inAppSentAt: { not: null }, AND: [unsetOrNull('inAppCompletedAt')] };
  const silent = await prisma.adminBroadcast.findMany({
    where: { updatedAt: { lt: silentSince(now) }, OR: [{ status: 'SENDING' }, inAppRunning] },
    select: SILENT_SELECT,
    take: SWEEP_LIMIT,
  });
  let taken: TakeOver = { closed: 0, resumed: [] };
  for (const row of silent) {
    const verdict = verdictOn(row, await readProgress(prisma, row.id), now);
    if (!(await writeBroadcast(prisma, { _id: objectId(row.id), updatedAt: row.updatedAt }, verdict.set, now))) continue;
    taken = { closed: taken.closed + (verdict.closes ? 1 : 0), resumed: [...taken.resumed, ...verdict.resumed] };
  }
  return taken;
}
