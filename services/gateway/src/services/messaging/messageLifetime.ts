/**
 * LA DURÉE DE VIE D'UN MESSAGE, côté écriture (#26334) — ce que l'envoi grave,
 * et ce que la réception arme. La loi (durées, échéances, filtre de lecture) est
 * `@meeshy/shared/utils/message-lifetime` ; ce module lui apporte les membres.
 *
 * ## Qui l'on attend, en conversation directe
 *
 * Les autres membres VIVANTS dont l'auteur peut voir la réception
 * (`subjectTraceVerdicts(…, 'delivery')`) : ceux qui la partagent, et ceux de
 * son Sang (#25217). Un fantôme ne compte pas : l'attendre dirait, par
 * l'échéance, le moment où il a reçu. Pour la même raison sa réception n'arme
 * jamais rien.
 *
 * **Une lecture tombée n'est pas un fantôme** : elle fait ATTENDRE, et n'arme
 * rien. L'inverse ferait disparaître, sur la foi d'un incident, un message que
 * personne n'a vu.
 *
 * ## Ce qui fait partir le minuteur
 *
 * - personne à attendre à l'envoi ⇒ l'envoi ;
 * - la ligne REMISE à l'appareil du dernier attendu ({@link startMessageLifetimes}) :
 *   une page servie, une livraison en direct, un vidage de file, un accusé qui la
 *   nomme. Jamais un accusé par PLAGE, qui couvre des lignes que rien n'a remises ;
 * - celui qu'on attendait devient fantôme ⇒ cet instant ({@link startLifetimesNobodyAwaits}) :
 *   un message vit toujours sa durée entière.
 *
 * Tout autre silence est déjà réglé par l'envoi : il grave l'échéance d'un
 * minuteur parti au plus tard, 30 jours après.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  isMessageLifetimeRunning,
  LATEST_DIRECT_LIFETIME_START_SECONDS,
  lifetimeEndsAfterReception,
  lifetimeStartsAtReception,
  messageLifetimeAtSend,
  withinMessageLifetime,
  type MessageLifetimeStamp,
} from '@meeshy/shared/utils/message-lifetime';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { unsetOrNull } from '../../utils/prisma-unset';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { rawCommandNumber } from '../engagement/rawCommandNumber';
import { subjectTraceVerdicts, traceVerdictsOf, type ReaderTraceDb, type TraceVerdict } from '../traces/traceSharing';

const logger = enhancedLogger.child({ module: 'messageLifetime' });

/** Le réglage tel qu'un envoi le lit sur sa conversation. */
export const CONVERSATION_LIFETIME_SELECT = { type: true, messageLifetimeSeconds: true } as const;
export type ConversationLifetimeSetting = { readonly type?: string | null; readonly messageLifetimeSeconds?: number | null };

/** Ce que graver une échéance lit. */
export type LifetimeAtSendDb = ReaderTraceDb & Pick<PrismaClient, 'conversation' | 'participant'>;
/** Ce que faire partir un minuteur lit et écrit. */
export type LifetimeTimerDb = ReaderTraceDb
  & Pick<PrismaClient, 'participant' | 'message' | 'messageStatusEntry' | 'notification' | '$runCommandRaw'>;

type Member = { readonly id: string; readonly userId: string | null };

/** Un tête-à-tête a deux membres ; la borne protège la lecture d'une donnée malformée, sans jamais en taire un. */
const DIRECT_MEMBERS_CEILING = 50;

const livingMembers = (prisma: Pick<PrismaClient, 'participant'>, conversationId: string): Promise<Member[]> =>
  prisma.participant.findMany({
    where: { conversationId, ...PARTICIPATION_VIVANTE },
    select: { id: true, userId: true },
    take: DIRECT_MEMBERS_CEILING,
  });

/** Ce que cet auteur peut lire de la réception de chaque autre membre, par `Participant.id`. */
const receptionsSeenBy = (
  prisma: ReaderTraceDb,
  living: readonly Member[],
  authorId: string | null | undefined,
): Promise<ReadonlyMap<string, TraceVerdict>> =>
  subjectTraceVerdicts(
    prisma,
    living.filter((member) => member.id !== authorId),
    living.find((member) => member.id === authorId)?.userId,
    'delivery',
  );

/** Attendu tant qu'on ne SAIT pas qu'il retient sa réception. */
const isAwaited = (reception: TraceVerdict | undefined): boolean => reception !== undefined && reception !== 'withheld';

export type LifetimeAtSendInput = {
  readonly conversationId: string;
  /** `Participant.id` de l'auteur : lui-même ne s'attend pas. */
  readonly senderId: string | null | undefined;
  /** Le réglage, si l'appelant l'a déjà lu ; absent ⇒ lu ici. */
  readonly conversation?: ConversationLifetimeSetting | null;
  readonly now?: Date;
};

async function stampAt(prisma: LifetimeAtSendDb, input: LifetimeAtSendInput): Promise<MessageLifetimeStamp | null> {
  const { conversationId, senderId, now = new Date() } = input;
  const conversation = input.conversation === undefined
    ? await prisma.conversation.findUnique({ where: { id: conversationId }, select: CONVERSATION_LIFETIME_SELECT })
    : input.conversation;
  if (!conversation?.messageLifetimeSeconds) return null;
  const awaitsReception = lifetimeStartsAtReception(conversation.type)
    && [...(await receptionsSeenBy(prisma, await livingMembers(prisma, conversationId), senderId)).values()].some(isAwaited);
  return messageLifetimeAtSend({
    conversationType: conversation.type,
    lifetimeSeconds: conversation.messageLifetimeSeconds,
    sentAt: now,
    awaitsReception,
  });
}

/**
 * Les colonnes que TOUT créateur de `Message` étale à côté de
 * `LIVE_MESSAGE_MARK` — message, ligne d'appel ou avis système : les lignes
 * système suivent la conversation (#26333). Vide sans réglage. Une lecture qui
 * échoue LÈVE : écrire sans échéance garderait un message qu'on a promis d'effacer.
 */
export async function lifetimeAtSend(prisma: LifetimeAtSendDb, input: LifetimeAtSendInput): Promise<MessageLifetimeStamp | Record<string, never>> {
  return (await stampAt(prisma, input)) ?? {};
}

const NO_LIFETIME = { lifetimeSeconds: null, lifetimeStartedAt: null, lifetimeEndsAt: null } as const;

/**
 * Les mêmes colonnes pour une ligne système RÉÉCRITE (avis répété, résumé d'un
 * appel) : elle suit le réglage du moment, `null` compris, comme la ligne neuve
 * qu'elle évite. En directe elle ATTEND de nouveau : avoir reçu « Appel en
 * cours » n'est pas avoir reçu son résumé.
 */
export async function lifetimeAtRewrite(prisma: LifetimeAtSendDb, input: LifetimeAtSendInput): Promise<MessageLifetimeStamp | typeof NO_LIFETIME> {
  return (await stampAt(prisma, input)) ?? NO_LIFETIME;
}

/** Ce qu'une remise doit avoir lu de chaque message pour en armer le minuteur. */
export const AWAITING_LIFETIME_SELECT = { senderId: true, lifetimeSeconds: true, lifetimeStartedAt: true, lifetimeEndsAt: true } as const;

export type AwaitingLifetimeRow = {
  readonly id: string;
  /** `Participant.id` de l'auteur. */
  readonly senderId?: string | null;
  readonly lifetimeSeconds?: number | null;
  readonly lifetimeStartedAt?: Date | string | null;
  readonly lifetimeEndsAt?: Date | string | null;
};

type Awaiting = { readonly id: string; readonly senderId: string; readonly lifetimeSeconds: number };

/** Une réception est-elle encore attendue ? Un minuteur parti, par elle ou au plus tard, ne coûte plus rien. */
export const awaitsReceptionAt = (at: Date) => (row: AwaitingLifetimeRow): row is AwaitingLifetimeRow & Awaiting =>
  typeof row.lifetimeSeconds === 'number'
  && typeof row.senderId === 'string'
  && !isMessageLifetimeRunning(row, at);

type StartedTimer = {
  readonly messageIds: readonly string[];
  readonly startedAt: Date;
  readonly endsAt: Date;
  /** Les membres dont les notifications s'arrêtent avec ces messages : tous, sauf leur auteur. */
  readonly recipients: readonly Member[];
};

/** `@@map` absent du modèle : la collection porte son nom. */
const MESSAGE_COLLECTION = 'Message';

const rawDate = (date: Date) => ({ $date: date.toISOString() });

/**
 * Grave le départ. Une commande, jamais un `updateMany` de Prisma : il avancerait
 * `updatedAt`, que l'auteur reçoit avec son message — l'instant même de la
 * réception. Elle est aussi atomique par message : de deux réceptions au même
 * instant, une seule le fait partir.
 */
async function engraveStart(prisma: Pick<PrismaClient, '$runCommandRaw'>, timer: StartedTimer): Promise<number> {
  const { messageIds, startedAt, endsAt } = timer;
  const written = await prisma.$runCommandRaw({
    update: MESSAGE_COLLECTION,
    updates: [{
      q: { _id: { $in: messageIds.map((id) => ({ $oid: id })) }, lifetimeStartedAt: null, lifetimeEndsAt: { $gt: rawDate(endsAt) } },
      u: { $set: { lifetimeStartedAt: rawDate(startedAt), lifetimeEndsAt: rawDate(endsAt) } },
      multi: true,
    }],
  });
  if (Array.isArray(written.writeErrors) && written.writeErrors.length > 0) throw new Error('message lifetime start refused by the database');
  return rawCommandNumber(written.nModified) ?? 0;
}

/**
 * Le minuteur part, une seule fois, et ne peut que RAPPROCHER l'échéance gravée
 * à l'envoi : une réception venue après le départ au plus tard ne repousse rien,
 * et un message échu ne se rouvre pas. Les notifications qui citent le message
 * s'arrêtent avec lui ; si leur écriture échoue, le balayage les retire. Celles
 * de l'AUTEUR ne bougent pas : leur échéance se sert, elle dirait la réception.
 */
async function startTimer(prisma: Pick<PrismaClient, '$runCommandRaw' | 'notification'>, timer: StartedTimer): Promise<number> {
  const { endsAt, recipients } = timer;
  const messageIds = [...timer.messageIds];
  const count = await engraveStart(prisma, timer);
  try {
    await prisma.notification.updateMany({
      where: {
        userId: { in: recipients.flatMap((member) => (member.userId ? [member.userId] : [])) },
        messageId: { in: messageIds },
        expiresAt: { gt: endsAt },
      },
      data: { expiresAt: endsAt },
    });
  } catch (error) {
    logger.warn('notifications not shortened with their message — the sweep retracts them', { count: messageIds.length, error });
  }
  return count;
}

type Expectation = {
  readonly conversationId: string;
  readonly messages: readonly Awaiting[];
  readonly at: Date;
  /** `Participant.id` de celui à qui ces messages viennent d'être remis ; absent, personne n'a rien reçu. */
  readonly receivedBy?: string;
};

/** Fait partir le minuteur de ceux de ces messages que plus personne n'attend. Rend combien sont partis. */
async function startThoseNobodyAwaits(prisma: LifetimeTimerDb, { conversationId, messages, at, receivedBy }: Expectation): Promise<number> {
  const living = await livingMembers(prisma, conversationId);
  const startAuthored = async (authorId: string): Promise<number> => {
    const receptions = await receptionsSeenBy(prisma, living, authorId);
    if (receivedBy !== undefined && receptions.get(receivedBy) !== 'shared') return 0;

    const authored = messages.filter((message) => message.senderId === authorId);
    const awaited = living.filter((member) => member.id !== receivedBy && isAwaited(receptions.get(member.id)));
    const received = await receivedPairs(prisma, authored, awaited);
    const due = authored.filter((message) => awaited.every((member) => received.has(pairKey(message.id, member.id))));
    const started = await Promise.all([...new Set(due.map((message) => message.lifetimeSeconds))].map((lifetimeSeconds) =>
      startTimer(prisma, {
        messageIds: due.filter((message) => message.lifetimeSeconds === lifetimeSeconds).map((message) => message.id),
        startedAt: at,
        endsAt: lifetimeEndsAfterReception({ lifetimeSeconds, receivedAt: at }),
        recipients: living.filter((member) => member.id !== authorId),
      })));
    return sum(started);
  };
  return sum(await Promise.all([...new Set(messages.map((message) => message.senderId))].map(startAuthored)));
}

const sum = (counts: readonly number[]): number => counts.reduce((total, count) => total + count, 0);

/**
 * Ces messages viennent d'être REMIS à `participantId` : fait partir le minuteur
 * de ceux que plus personne n'attend, qu'une plage les ait déjà accusés ou non.
 * Best-effort : en cas d'échec, l'échéance gravée à l'envoi fait foi.
 */
export async function startMessageLifetimes(
  prisma: LifetimeTimerDb,
  input: { readonly conversationId: string; readonly participantId: string; readonly messages: readonly AwaitingLifetimeRow[]; readonly at: Date },
): Promise<void> {
  const { conversationId, participantId, at } = input;
  const messages = input.messages.filter(awaitsReceptionAt(at)).filter((message) => message.senderId !== participantId);
  if (messages.length === 0) return;
  try {
    await startThoseNobodyAwaits(prisma, { conversationId, messages, at, receivedBy: participantId });
  } catch (error) {
    logger.error('message lifetimes not started — the deadline set at send stands', { conversationId, participantId, count: messages.length, error });
  }
}

const pairKey = (messageId: string, participantId: string): string => `${messageId}:${participantId}`;

async function receivedPairs(
  prisma: Pick<PrismaClient, 'messageStatusEntry'>,
  messages: readonly Pick<Awaiting, 'id'>[],
  members: readonly Member[],
): Promise<ReadonlySet<string>> {
  if (members.length === 0) return new Set();
  const entries = await prisma.messageStatusEntry.findMany({
    where: { messageId: { in: messages.map((m) => m.id) }, participantId: { in: members.map((m) => m.id) } },
    select: { messageId: true, participantId: true, deliveredAt: true },
  });
  return new Set(entries.filter((entry) => entry.deliveredAt != null).map((entry) => pairKey(entry.messageId, entry.participantId)));
}

const REARM_BATCH = 500;

/**
 * Ce compte vient de retenir sa réception : les messages directs qui
 * n'attendaient plus que lui partent de CET instant. Sans effet pour un compte
 * qui partage, ou dont le réglage ne se lit pas. Best-effort.
 */
export async function startLifetimesNobodyAwaits(prisma: LifetimeTimerDb, userId: string, at: Date = new Date()): Promise<void> {
  try {
    if ((await traceVerdictsOf(prisma, [userId], 'delivery')).get(userId) !== 'withheld') return;
    const mine = await prisma.participant.findMany({
      where: {
        userId,
        ...PARTICIPATION_VIVANTE,
        // Réglée un jour, désactivée depuis ou non : c'est la durée GRAVÉE sur le message qui compte.
        conversation: { type: 'direct', messageLifetimeSeconds: { isSet: true } },
      },
      select: { id: true, conversationId: true },
    });
    for (const { id: participantId, conversationId } of mine) await startWaiting(prisma, { conversationId, participantId, at });
  } catch (error) {
    logger.error('waiting message lifetimes not started after a privacy change', { userId, error });
  }
}

async function startWaiting(
  prisma: LifetimeTimerDb,
  target: { readonly conversationId: string; readonly participantId: string; readonly at: Date },
): Promise<void> {
  const { conversationId, participantId, at } = target;
  const waiting = await prisma.message.findMany({
    where: withinMessageLifetime({
      conversationId,
      deletedAt: null,
      senderId: { not: participantId },
      createdAt: { gt: new Date(at.getTime() - LATEST_DIRECT_LIFETIME_START_SECONDS * 1000) },
      lifetimeSeconds: { gt: 0 },
      ...unsetOrNull('lifetimeStartedAt'),
    }, at),
    select: { id: true, ...AWAITING_LIFETIME_SELECT },
    orderBy: { createdAt: 'desc' },
    take: REARM_BATCH,
  });
  const messages = waiting.filter(awaitsReceptionAt(at));
  if (messages.length === 0) return;
  const started = await startThoseNobodyAwaits(prisma, { conversationId, messages, at });
  if (waiting.length === REARM_BATCH && started > 0) await startWaiting(prisma, target);
}
