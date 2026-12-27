import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  EPHEMERAL_UNAVAILABILITY_GRACE_MS,
  isAfterReadEphemeral,
} from '@meeshy/shared/utils/ephemeral-countdown';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { unsetOrNull } from '../../utils/prisma-unset';
import type { EphemeralExpiryEntry } from '../EphemeralRecipientExpiryService';

const logger = enhancedLogger.child({ module: 'consumeAfterReadMessages' });

/**
 * CONSOMMER une flamme-œil — « vu puis quitté » (#8302, directive porteur
 * 2026-09-27).
 *
 * ─── CE QUE LA CONSOMMATION ÉCRIT ───────────────────────────────────────────
 *
 * 1. `MessageStatusEntry.ephemeralExpiresAt = now` sur la ligne de l'APPELANT,
 *    et d'elle seule : c'est `D(u)` d'un éphémère à durée, posée par la
 *    consommation au lieu de la réception. Le balayage par lecteur
 *    (`EphemeralRecipientExpiryService`) la reconnaît telle quelle ; la route
 *    l'expire sans l'attendre (`expireNow`).
 * 2. `Message.expiresAt` RAPPROCHÉ à `max D(u) + 1 h` quand le DERNIER
 *    destinataire actif a consommé : la destruction du contenu suit alors.
 *    Tant qu'un destinataire manque, la colonne garde le plafond de rétention
 *    posé à l'envoi (`ephemeralSendFields`). L'expéditeur, lui, perd la bulle
 *    à `max D(u)` quand le feu lui est annoncé (`afterReadConsumption`), ou à
 *    la destruction quand il ne l'est pas.
 *
 * ─── FERMÉ PAR DÉFAUT ───────────────────────────────────────────────────────
 *
 * Un identifiant qui ne désigne pas une flamme-œil de CETTE conversation,
 * encore servie, dont l'appelant n'est pas l'auteur, est ignoré sans bruit :
 * la réponse ne dit que ce qui a été consommé.
 *
 * ─── IDEMPOTENTE ────────────────────────────────────────────────────────────
 *
 * Une échéance déjà passée n'est jamais repoussée ; un second appel rend la
 * même ligne, et c'est la revendication write-once de `expireNow` qui refuse
 * de rejouer l'annonce. `seenByAll` est RECALCULÉ à chaque appel, y compris un
 * rejeu : un rapprochement ou une annonce qui a échoué se rattrape au suivant.
 */

export type AfterReadConsumePrisma = Pick<PrismaClient, 'message' | 'messageStatusEntry' | 'participant'>;

export interface ConsumeAfterReadParams {
  readonly conversationId: string;
  /** `Participant.id` de l'appelant — la clé de `MessageStatusEntry`. */
  readonly participantId: string;
  readonly messageIds: readonly string[];
  readonly now: Date;
}

export interface ConsumedAfterRead {
  /** Les messages consommés par l'appelant — cet appel ou un précédent. */
  readonly consumed: string[];
  /** Ses lignes, à remettre à `EphemeralRecipientExpiryService.expireNow`. */
  readonly entries: EphemeralExpiryEntry[];
  /**
   * #18556 — les messages consommés que TOUS les destinataires actifs ont
   * désormais vus, avec `max D(u)` : l'instant où le dernier a vu puis quitté.
   */
  readonly seenByAll: Array<{ readonly id: string; readonly senderId: string; readonly at: Date }>;
}

/**
 * Au-delà, « tous ont vu » ne se prouve pas en une lecture bornée : la
 * destruction attend alors le plafond de rétention, jamais une supposition.
 */
const RECIPIENT_SCAN_CAP = 500;

interface FlameRow {
  id: string;
  senderId: string;
  effectFlags: number | null;
}

const DEADLINE_SET = [
  { ephemeralExpiresAt: { isSet: true } },
  { ephemeralExpiresAt: { not: null } },
];

export async function consumeAfterReadMessages(
  prisma: AfterReadConsumePrisma,
  params: ConsumeAfterReadParams,
): Promise<ConsumedAfterRead> {
  const rows = (await prisma.message.findMany({
    where: {
      id: { in: [...params.messageIds] },
      conversationId: params.conversationId,
      ...unsetOrNull('deletedAt'),
    },
    select: { id: true, senderId: true, effectFlags: true },
  })) as FlameRow[];

  const flames = rows.filter(
    (row) => isAfterReadEphemeral(row.effectFlags) && row.senderId !== params.participantId,
  );

  const consumed: string[] = [];
  const entries: EphemeralExpiryEntry[] = [];
  const seenByAll: Array<{ id: string; senderId: string; at: Date }> = [];
  for (const row of flames) {
    const entry = await claimReaderDeadline(prisma, params, row.id);
    if (!entry) continue;
    consumed.push(row.id);
    entries.push(entry);
    const at = await scheduleDestructionWhenAllSeen(prisma, params, row).catch((err) => {
      logger.warn('after-read destruction scheduling failed', { messageId: row.id, err });
      return null;
    });
    if (at) seenByAll.push({ id: row.id, senderId: row.senderId, at });
  }

  return { consumed, entries, seenByAll };
}

/** @returns `false` si ce lecteur a déjà une ligne pour ce message. */
async function createReaderDeadline(
  prisma: AfterReadConsumePrisma,
  { participantId, conversationId, now }: ConsumeAfterReadParams,
  messageId: string,
): Promise<boolean> {
  const existing = await prisma.messageStatusEntry.findFirst({ where: { messageId, participantId }, select: { id: true } });
  if (existing) return false;
  try {
    await prisma.messageStatusEntry.create({ data: { messageId, conversationId, participantId, ephemeralExpiresAt: now } });
    return true;
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== 'P2002') throw err;
    return false;
  }
}

async function claimReaderDeadline(
  prisma: AfterReadConsumePrisma,
  params: ConsumeAfterReadParams,
  messageId: string,
): Promise<EphemeralExpiryEntry | null> {
  const { participantId, now } = params;
  const claim = async () =>
    ((await prisma.messageStatusEntry.updateMany({
      where: {
        messageId,
        participantId,
        OR: [...unsetOrNull('ephemeralExpiresAt').OR, { ephemeralExpiresAt: { gt: now } }],
      },
      data: { ephemeralExpiresAt: now },
    }))?.count ?? 0) > 0;

  // Vu avant l'accusé de réception : la ligne n'existe pas encore. Si la remise du message la pose entre-temps, elle
  // arrive sans échéance : on la réclame à nouveau. Une échéance déjà passée, elle, ne se réclame plus.
  if (!(await claim()) && !(await createReaderDeadline(prisma, params, messageId))) await claim();

  const entry = (await prisma.messageStatusEntry.findFirst({
    where: { messageId, participantId },
    select: { id: true, messageId: true, conversationId: true, participantId: true, ephemeralExpiresAt: true },
  })) as EphemeralExpiryEntry | null;

  return entry?.ephemeralExpiresAt instanceof Date ? entry : null;
}

/** @returns `max D(u)` quand tous les destinataires actifs ont une échéance, sinon `null`. */
async function scheduleDestructionWhenAllSeen(
  prisma: AfterReadConsumePrisma,
  params: ConsumeAfterReadParams,
  row: FlameRow,
): Promise<Date | null> {
  const participants = (await prisma.participant.findMany({
    where: { conversationId: params.conversationId, isActive: true },
    select: { id: true },
    take: RECIPIENT_SCAN_CAP,
  })) as Array<{ id: string }>;
  if (participants.length >= RECIPIENT_SCAN_CAP) return null;

  const recipients = participants.map((p) => p.id).filter((id) => id !== row.senderId);
  if (recipients.length === 0) return null;

  const seen = (await prisma.messageStatusEntry.findMany({
    where: { messageId: row.id, participantId: { in: recipients }, AND: DEADLINE_SET },
    select: { participantId: true, ephemeralExpiresAt: true },
  })) as Array<{ participantId: string; ephemeralExpiresAt: Date | null }>;

  const deadlines = seen
    .map((entry) => entry.ephemeralExpiresAt)
    .filter((deadline): deadline is Date => deadline instanceof Date);
  const seenBy = new Set(seen.filter((entry) => entry.ephemeralExpiresAt instanceof Date).map((e) => e.participantId));
  if (!recipients.every((id) => seenBy.has(id))) return null;

  const latest = Math.max(...deadlines.map((deadline) => deadline.getTime()));
  const destruction = new Date(latest + EPHEMERAL_UNAVAILABILITY_GRACE_MS);

  // RAPPROCHER seulement : ni le plafond de rétention ni la grâce d'une vue
  // unique ne se repoussent.
  await prisma.message.updateMany({
    where: {
      id: row.id,
      OR: [...unsetOrNull('expiresAt').OR, { expiresAt: { gt: destruction } }],
    },
    data: { expiresAt: destruction },
  });
  return new Date(latest);
}
