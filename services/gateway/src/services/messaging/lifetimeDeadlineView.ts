/**
 * QUI LIT L'ÉCHÉANCE d'un message (#26334) — elle ne dit jamais plus que
 * l'accusé de réception.
 *
 * En directe, le minuteur part quand l'autre a REÇU : l'échéance moins la durée
 * dit cet instant, et une échéance partie de l'envoi dit que l'autre est
 * fantôme. L'auteur ne la lit donc que si la réception de CHAQUE autre personne
 * de la conversation, partie ou non, lui est servie (`readerTraceGate`,
 * réciprocité et Sang compris). Sinon il lit `null`, comme pendant l'attente ;
 * `message:expired` et `/sync` retirent le message à la fin.
 *
 * Le destinataire la lit toujours : c'est sa propre réception. En groupe elle ne
 * dit que l'heure de l'envoi : tout le monde la lit.
 *
 * FERMÉ : une lecture tombée, un lecteur inconnu ou une ligne que l'appelant
 * n'a pas donnée ⇒ l'échéance ne se lit pas.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  isMessageLifetimeRunning,
  lifetimeStartsAtReception,
  servedMessageLifetimeFor,
  WITHOUT_RAW_LIFETIME,
  type ServedMessageLifetime,
} from '@meeshy/shared/utils/message-lifetime';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { readerTraceGate, type ReaderTraceDb } from '../traces/traceSharing';

const logger = enhancedLogger.child({ module: 'lifetimeDeadlineView' });

export type LifetimeDeadlineDb = ReaderTraceDb & Pick<PrismaClient, 'participant'>;

export type DeadlineRow<D extends Date | string = Date | string> = {
  readonly id: string;
  /** `Participant.id` de l'auteur. */
  readonly senderId?: string | null;
  /** Le même, là où `senderId` porte déjà le compte de l'auteur (message tout juste envoyé). */
  readonly senderParticipantId?: string | null;
  readonly lifetimeSeconds?: number | null;
  readonly lifetimeStartedAt?: Date | string | null;
  readonly lifetimeEndsAt?: D | null;
};

/** Ce lecteur lit-il l'échéance de cette ligne ? */
export type DeadlineView = (row: { readonly id?: string | null }) => boolean;

export const NO_DEADLINE_READ: DeadlineView = () => false;

const authorOf = (row: Pick<DeadlineRow, 'senderId' | 'senderParticipantId'>): string | null | undefined =>
  row.senderParticipantId ?? row.senderId;

/** Un tête-à-tête a deux participants ; la borne protège la lecture d'une donnée malformée. */
const DIRECT_PARTICIPANTS_CEILING = 50;

type Author = { readonly id: string; readonly userId: string | null; readonly conversationId: string };

/** Parmi ces auteurs de messages directs, ceux à qui la réception de chaque autre participant est servie. */
async function authorsServedReceptions(prisma: LifetimeDeadlineDb, authors: readonly Author[]): Promise<string[]> {
  if (authors.length === 0) return [];
  const participants = await prisma.participant.findMany({
    where: { conversationId: { in: authors.map((author) => author.conversationId) } },
    select: { id: true, userId: true, conversationId: true },
    take: authors.length * DIRECT_PARTICIPANTS_CEILING,
  });
  const readers = [...new Set(authors.map((author) => author.userId))];
  const served = await Promise.all(readers.map(async (readerUserId) => {
    const gate = await readerTraceGate(prisma, readerUserId, participants.map((participant) => participant.userId), ['delivery']);
    return authors.filter((author) => author.userId === readerUserId && participants
      .filter((other) => other.conversationId === author.conversationId && other.id !== author.id)
      .every((other) => gate.visible('delivery', other.userId)));
  }));
  return served.flat().map((author) => author.id);
}

async function authorsReadingDeadlines(prisma: LifetimeDeadlineDb, authorIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (authorIds.length === 0) return new Set();
  try {
    const authors = await prisma.participant.findMany({
      where: { id: { in: [...authorIds] } },
      select: { id: true, userId: true, conversationId: true, conversation: { select: { type: true } } },
      take: authorIds.length,
    });
    const isDirect = (author: (typeof authors)[number]) => lifetimeStartsAtReception(author.conversation.type);
    return new Set([
      ...authors.filter((author) => !isDirect(author)).map((author) => author.id),
      ...await authorsServedReceptions(prisma, authors.filter(isDirect)),
    ]);
  } catch (error) {
    logger.warn('message deadlines withheld from their authors — receptions unreadable', { count: authorIds.length, error });
    return new Set();
  }
}

/**
 * Pour une page lue par UN lecteur, connu par ses `Participant.id` (un par
 * conversation de la page). Aucune requête tant qu'aucun de SES messages ne
 * porte un minuteur parti.
 */
export async function lifetimeDeadlineView(
  prisma: LifetimeDeadlineDb,
  input: { readonly rows: readonly DeadlineRow[]; readonly readerParticipantIds: Iterable<string | null | undefined>; readonly now?: Date },
): Promise<DeadlineView> {
  const { rows, now = new Date() } = input;
  const own = new Set([...input.readerParticipantIds].filter(Boolean));
  if (own.size === 0) return NO_DEADLINE_READ;
  const running = rows.filter((row) => Boolean(authorOf(row)) && isMessageLifetimeRunning(row, now));
  const mine = running.map(authorOf).filter((author) => own.has(author));
  const allowed = await authorsReadingDeadlines(prisma, [...new Set(mine)]);
  const readable = new Set(running.filter((row) => !own.has(authorOf(row)) || allowed.has(authorOf(row))).map((row) => row.id));
  return ({ id }) => readable.has(id);
}

/**
 * L'auteur de cette ligne lit-il son échéance ? C'est aussi ce que peut porter
 * une charge COMMUNE : une room ne distingue pas l'auteur des autres.
 */
export async function authorReadsDeadline(prisma: LifetimeDeadlineDb, row: DeadlineRow, now: Date = new Date()): Promise<boolean> {
  return (await lifetimeDeadlineView(prisma, { rows: [row], readerParticipantIds: [authorOf(row)], now }))(row);
}

/**
 * L'échéance d'une notification adressée à l'AUTEUR du message, une réaction par
 * exemple : `Notification.expiresAt` se sert. S'il ne lit pas celle du message,
 * la durée comptée d'ici, qui ne dit rien de la réception ; le balayage retire
 * de toute façon la notification avec son message.
 */
export async function authorNotificationDeadline(
  prisma: LifetimeDeadlineDb,
  row: DeadlineRow | null | undefined,
  now: Date = new Date(),
): Promise<Date | null> {
  if (row?.lifetimeSeconds == null || row.lifetimeEndsAt == null) return null;
  return await authorReadsDeadline(prisma, row, now)
    ? new Date(row.lifetimeEndsAt)
    : new Date(now.getTime() + row.lifetimeSeconds * 1000);
}

/** `served`, telle que l'AUTEUR de `row` la lit : ses colonnes brutes diraient quand l'autre a reçu. */
export async function withAuthorLifetime<T extends object, D extends Date | string = Date>(
  prisma: LifetimeDeadlineDb,
  served: T,
  row: DeadlineRow<D> & { readonly messageSource?: string | null },
): Promise<Omit<T, keyof typeof WITHOUT_RAW_LIFETIME> & ServedMessageLifetime<D>> {
  const readsDeadline = await authorReadsDeadline(prisma, row);
  return { ...served, ...WITHOUT_RAW_LIFETIME, ...servedMessageLifetimeFor({ ...row, messageSource: row.messageSource }, { readsDeadline }) };
}
