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
 * par l'écriture de ses préférences. Tout autre silence est borné par le plafond
 * de 30 jours que l'envoi a déjà posé.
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
type LifetimeAtReceptionDb = TraceSharingDb & Pick<PrismaClient, 'participant' | 'message' | 'messageStatusEntry'>;

type Member = { readonly id: string; readonly userId: string | null };

/** Un tête-à-tête a deux membres ; la borne protège la lecture d'une donnée malformée, sans jamais en taire un. */
const DIRECT_MEMBERS_CEILING = 50;

/** Les membres vivants dont la réception est partagée — ceux qu'un minuteur attend. */
async function awaitedMembers(prisma: TraceSharingDb & Pick<PrismaClient, 'participant'>, conversationId: string): Promise<readonly Member[]> {
  const members = await prisma.participant.findMany({
    where: { conversationId, ...PARTICIPATION_VIVANTE },
    select: { id: true, userId: true },
    take: DIRECT_MEMBERS_CEILING,
  });
  const withheld = await usersWithholdingTrace(prisma, members, 'delivery');
  return members.filter((member) => !member.userId || !withheld.has(member.userId));
}

export type LifetimeAtSendInput = {
  readonly conversationId: string;
  /** `Participant.id` de l'auteur : lui-même ne s'attend pas. */
  readonly senderId: string | null | undefined;
  /** Le réglage, si l'appelant l'a déjà lu ; absent ⇒ lu ici. */
  readonly conversation?: ConversationLifetimeSetting | null;
  readonly now?: Date;
};

/**
 * Les colonnes que TOUT créateur de `Message` étale à côté de
 * `LIVE_MESSAGE_MARK` — message, ligne d'appel ou avis système : les lignes
 * système suivent la conversation (#26333). Vide sans réglage. Une lecture qui
 * échoue LÈVE : écrire sans échéance garderait un message qu'on a promis d'effacer.
 */
export async function lifetimeAtSend(prisma: LifetimeAtSendDb, input: LifetimeAtSendInput): Promise<MessageLifetimeStamp | Record<string, never>> {
  const { conversationId, senderId, now = new Date() } = input;
  const conversation = input.conversation === undefined
    ? await prisma.conversation.findUnique({ where: { id: conversationId }, select: CONVERSATION_LIFETIME_SELECT })
    : input.conversation;
  if (!conversation?.messageLifetimeSeconds) return {};
  const awaitsReception = lifetimeStartsAtReception(conversation.type)
    && (await awaitedMembers(prisma, conversationId)).some((member) => member.id !== senderId);
  return messageLifetimeAtSend({
    conversationType: conversation.type,
    lifetimeSeconds: conversation.messageLifetimeSeconds,
    sentAt: now,
    awaitsReception,
  }) ?? {};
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

/**
 * `participantId` vient de recevoir ces messages : arme ceux que plus personne
 * n'attend. Write-once (`lifetimeStartedAt` nul ou absent) : la réception
 * suivante ne repousse rien. Un plafond déjà passé ne se rouvre pas.
 * Best-effort — un échec laisse le plafond de 30 jours faire foi.
 */
export async function startMessageLifetimes(
  prisma: LifetimeAtReceptionDb,
  input: { readonly conversationId: string; readonly participantId: string; readonly messages: readonly AwaitingLifetimeRow[]; readonly at: Date },
): Promise<void> {
  const { conversationId, participantId, at } = input;
  const waiting = input.messages.filter(awaitsReception);
  if (waiting.length === 0) return;
  try {
    const awaited = await awaitedMembers(prisma, conversationId);
    if (!awaited.some((member) => member.id === participantId)) return;

    const others = awaited.filter((member) => member.id !== participantId);
    const received = others.length === 0 ? new Set<string>() : await receivedPairs(prisma, waiting, others);
    const due = waiting.filter((message) =>
      others.every((member) => member.id === message.senderId || received.has(pairKey(message.id, member.id))));

    const byDuration = new Map<number, string[]>();
    for (const message of due) byDuration.set(message.lifetimeSeconds, [...(byDuration.get(message.lifetimeSeconds) ?? []), message.id]);
    for (const [lifetimeSeconds, ids] of byDuration) {
      await prisma.message.updateMany({
        where: withinMessageLifetime({ id: { in: ids }, ...unsetOrNull('lifetimeStartedAt') }, at),
        data: { lifetimeStartedAt: at, lifetimeEndsAt: lifetimeEndsAfterReception({ lifetimeSeconds, receivedAt: at }) },
      });
    }
  } catch (error) {
    logger.error('message lifetimes not started — the 30-day cap stands', { conversationId, participantId, count: waiting.length, error });
  }
}

const pairKey = (messageId: string, participantId: string): string => `${messageId}:${participantId}`;

async function receivedPairs(
  prisma: Pick<PrismaClient, 'messageStatusEntry'>,
  messages: readonly Awaiting[],
  members: readonly Member[],
): Promise<ReadonlySet<string>> {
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
export async function startLifetimesNobodyAwaits(
  prisma: TraceSharingDb & Pick<PrismaClient, 'participant' | 'message'>,
  userId: string,
): Promise<void> {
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
  prisma: TraceSharingDb & Pick<PrismaClient, 'participant' | 'message'>,
  target: { readonly conversationId: string; readonly participantId: string },
): Promise<void> {
  const awaited = await awaitedMembers(prisma, target.conversationId);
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
    await prisma.message.updateMany({
      where: { id: message.id, ...unsetOrNull('lifetimeStartedAt') },
      data: {
        lifetimeStartedAt: message.createdAt,
        lifetimeEndsAt: lifetimeEndsAfterReception({ lifetimeSeconds: message.lifetimeSeconds ?? 0, receivedAt: message.createdAt }),
      },
    });
  }
}
