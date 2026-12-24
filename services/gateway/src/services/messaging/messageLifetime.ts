/**
 * LA DURÉE DE VIE D'UN MESSAGE, côté écriture (#26334) — ce que l'envoi grave,
 * et ce que la réception arme. La loi (durées, échéances, filtre de lecture) est
 * `@meeshy/shared/utils/message-lifetime` ; ce module lui apporte les membres.
 *
 * ## Qui l'on attend, en conversation directe
 *
 * Les autres membres VIVANTS dont la réception est partagée (`sharesTrace(…,
 * 'delivery')`). Un fantôme ne compte pas : l'attendre dirait, par l'échéance
 * servie, le moment où il a reçu — ce que son réglage retient. Pour la même
 * raison sa réception n'arme jamais rien.
 *
 * Personne à attendre à l'envoi ⇒ départ à l'envoi. Personne à attendre PLUS
 * TARD (le pair est devenu fantôme) ⇒ {@link startLifetimesNobodyAwaits}, appelé
 * par l'écriture de ses préférences. Tout autre silence est déjà réglé par
 * l'envoi : il grave l'échéance d'un minuteur parti au plus tard, 30 jours après.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  lifetimeEndsAfterReception,
  lifetimeStartsAtReception,
  messageLifetimeAtSend,
  withinMessageLifetime,
  type MessageLifetimeStamp,
} from '@meeshy/shared/utils/message-lifetime';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { unsetOrNull } from '../../utils/prisma-unset';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { partySharesTrace, usersWithholdingTrace, type TraceSharingDb } from '../traces/traceSharing';

const logger = enhancedLogger.child({ module: 'messageLifetime' });

/** Le réglage tel qu'un envoi le lit sur sa conversation. */
export const CONVERSATION_LIFETIME_SELECT = { type: true, messageLifetimeSeconds: true } as const;
export type ConversationLifetimeSetting = { readonly type?: string | null; readonly messageLifetimeSeconds?: number | null };

type LifetimeAtSendDb = TraceSharingDb & Pick<PrismaClient, 'conversation' | 'participant'>;
type LifetimeAtReceptionDb = TraceSharingDb & Pick<PrismaClient, 'participant' | 'message' | 'messageStatusEntry' | 'notification'>;
type LifetimeFromSendDb = TraceSharingDb & Pick<PrismaClient, 'participant' | 'message' | 'notification'>;

type Member = { readonly id: string; readonly userId: string | null };
type Members = {
  readonly living: readonly Member[];
  /** Ceux dont la réception est partagée — ceux qu'un minuteur attend. */
  readonly awaited: readonly Member[];
};

/** Un tête-à-tête a deux membres ; la borne protège la lecture d'une donnée malformée, sans jamais en taire un. */
const DIRECT_MEMBERS_CEILING = 50;

async function membersOf(prisma: TraceSharingDb & Pick<PrismaClient, 'participant'>, conversationId: string): Promise<Members> {
  const living = await prisma.participant.findMany({
    where: { conversationId, ...PARTICIPATION_VIVANTE },
    select: { id: true, userId: true },
    take: DIRECT_MEMBERS_CEILING,
  });
  const withheld = await usersWithholdingTrace(prisma, living, 'delivery');
  return { living, awaited: living.filter((member) => !member.userId || !withheld.has(member.userId)) };
}

export type LifetimeAtSendInput = {
  readonly conversationId: string;
  /** `Participant.id` de l'auteur : lui-même ne s'attend pas. */
  readonly senderId: string | null | undefined;
  /** Le réglage, si l'appelant l'a déjà lu ; absent ⇒ lu ici. */
  readonly conversation?: ConversationLifetimeSetting | null;
  readonly now?: Date;
};

/** Reste-t-il quelqu'un à attendre parmi `others`, les membres attendus autres que l'auteur ? */
type StillAwaits = (others: readonly Member[]) => boolean | Promise<boolean>;

async function stampAt(prisma: LifetimeAtSendDb, input: LifetimeAtSendInput, stillAwaits: StillAwaits): Promise<MessageLifetimeStamp | null> {
  const { conversationId, senderId, now = new Date() } = input;
  const conversation = input.conversation === undefined
    ? await prisma.conversation.findUnique({ where: { id: conversationId }, select: CONVERSATION_LIFETIME_SELECT })
    : input.conversation;
  if (!conversation?.messageLifetimeSeconds) return null;
  const awaitsReception = lifetimeStartsAtReception(conversation.type)
    && await stillAwaits((await membersOf(prisma, conversationId)).awaited.filter((member) => member.id !== senderId));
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
  return (await stampAt(prisma, input, (others) => others.length > 0)) ?? {};
}

const NO_LIFETIME = { lifetimeSeconds: null, lifetimeStartedAt: null, lifetimeEndsAt: null } as const;

/**
 * Les mêmes colonnes pour une ligne système RÉÉCRITE (`repeatedNotice.ts`) : elle
 * suit le réglage du moment, `null` compris, comme la ligne neuve qu'elle évite.
 * En directe, elle n'attend que ceux qui ne l'ont pas encore reçue : une
 * réception ne se grave qu'une fois, et n'armerait plus rien.
 */
export async function lifetimeAtRewrite(
  prisma: LifetimeAtSendDb & Pick<PrismaClient, 'messageStatusEntry'>,
  input: LifetimeAtSendInput & { readonly messageId: string },
): Promise<MessageLifetimeStamp | typeof NO_LIFETIME> {
  const { messageId } = input;
  return (await stampAt(prisma, input, async (others) => {
    const received = await receivedPairs(prisma, [{ id: messageId }], others);
    return others.some((member) => !received.has(pairKey(messageId, member.id)));
  })) ?? NO_LIFETIME;
}

/** Ce que le gel de réception a déjà lu de chaque message qu'il vient de graver. */
export const AWAITING_LIFETIME_SELECT = { senderId: true, lifetimeSeconds: true, lifetimeStartedAt: true } as const;

export type AwaitingLifetimeRow = {
  readonly id: string;
  readonly senderId?: string;
  readonly lifetimeSeconds?: number | null;
  readonly lifetimeStartedAt?: Date | null;
};

type Awaiting = { readonly id: string; readonly senderId: string; readonly lifetimeSeconds: number };

const awaitsReception = (row: AwaitingLifetimeRow): row is AwaitingLifetimeRow & Awaiting =>
  typeof row.lifetimeSeconds === 'number' && row.lifetimeStartedAt == null && typeof row.senderId === 'string';

type StartedTimer = {
  readonly messageIds: readonly string[];
  readonly startedAt: Date;
  readonly endsAt: Date;
  readonly members: readonly Member[];
};

/**
 * Le minuteur part, une seule fois, et ne peut que RAPPROCHER l'échéance gravée
 * à l'envoi : une réception venue après le départ au plus tard ne repousse rien,
 * et un message échu ne se rouvre pas. Les notifications qui citent le message
 * s'arrêtent avec lui ; si leur écriture échoue, le balayage les retire.
 */
async function startTimer(prisma: Pick<PrismaClient, 'message' | 'notification'>, timer: StartedTimer): Promise<void> {
  const { startedAt, endsAt, members } = timer;
  const messageIds = [...timer.messageIds];
  await prisma.message.updateMany({
    where: { id: { in: messageIds }, lifetimeEndsAt: { gt: endsAt }, ...unsetOrNull('lifetimeStartedAt') },
    data: { lifetimeStartedAt: startedAt, lifetimeEndsAt: endsAt },
  });
  try {
    await prisma.notification.updateMany({
      where: {
        userId: { in: members.flatMap((member) => (member.userId ? [member.userId] : [])) },
        messageId: { in: messageIds },
        expiresAt: { gt: endsAt },
      },
      data: { expiresAt: endsAt },
    });
  } catch (error) {
    logger.warn('notifications not shortened with their message — the sweep retracts them', { count: messageIds.length, error });
  }
}

/**
 * `participantId` vient de recevoir ces messages : fait partir le minuteur de
 * ceux que plus personne n'attend. Best-effort : en cas d'échec, l'échéance
 * gravée à l'envoi fait foi.
 */
export async function startMessageLifetimes(
  prisma: LifetimeAtReceptionDb,
  input: { readonly conversationId: string; readonly participantId: string; readonly messages: readonly AwaitingLifetimeRow[]; readonly at: Date },
): Promise<void> {
  const { conversationId, participantId, at } = input;
  const waiting = input.messages.filter(awaitsReception);
  if (waiting.length === 0) return;
  try {
    const { living, awaited } = await membersOf(prisma, conversationId);
    if (!awaited.some((member) => member.id === participantId)) return;

    const others = awaited.filter((member) => member.id !== participantId);
    const received = await receivedPairs(prisma, waiting, others);
    const due = waiting.filter((message) =>
      others.every((member) => member.id === message.senderId || received.has(pairKey(message.id, member.id))));

    const byDuration = new Map<number, string[]>();
    for (const message of due) byDuration.set(message.lifetimeSeconds, [...(byDuration.get(message.lifetimeSeconds) ?? []), message.id]);
    for (const [lifetimeSeconds, messageIds] of byDuration) {
      await startTimer(prisma, { messageIds, startedAt: at, endsAt: lifetimeEndsAfterReception({ lifetimeSeconds, receivedAt: at }), members: living });
    }
  } catch (error) {
    logger.error('message lifetimes not started — the deadline set at send stands', { conversationId, participantId, count: waiting.length, error });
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
 * n'attendaient plus que lui partent de leur ENVOI, comme s'il avait toujours
 * été fantôme. Sans effet pour un compte qui partage. Best-effort.
 */
export async function startLifetimesNobodyAwaits(prisma: LifetimeFromSendDb, userId: string): Promise<void> {
  try {
    if (await partySharesTrace(prisma, { userId }, 'delivery')) return;
    const mine = await prisma.participant.findMany({
      where: {
        userId,
        ...PARTICIPATION_VIVANTE,
        conversation: { type: 'direct', messageLifetimeSeconds: { gt: 0 } },
      },
      select: { id: true, conversationId: true },
    });
    for (const { id: participantId, conversationId } of mine) await startFromSend(prisma, { conversationId, participantId });
  } catch (error) {
    logger.error('waiting message lifetimes not started after a privacy change', { userId, error });
  }
}

async function startFromSend(
  prisma: LifetimeFromSendDb,
  target: { readonly conversationId: string; readonly participantId: string },
): Promise<void> {
  const { living, awaited } = await membersOf(prisma, target.conversationId);
  const waiting = await prisma.message.findMany({
    where: withinMessageLifetime({
      conversationId: target.conversationId,
      deletedAt: null,
      senderId: { not: target.participantId },
      lifetimeSeconds: { gt: 0 },
      ...unsetOrNull('lifetimeStartedAt'),
    }),
    select: { id: true, senderId: true, lifetimeSeconds: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: REARM_BATCH,
  });
  const orphaned = waiting.filter((message) => awaited.every((member) => member.id === message.senderId));
  for (const message of orphaned) {
    const startedAt = message.createdAt;
    const endsAt = lifetimeEndsAfterReception({ lifetimeSeconds: message.lifetimeSeconds ?? 0, receivedAt: startedAt });
    await startTimer(prisma, { messageIds: [message.id], startedAt, endsAt, members: living });
  }
}
