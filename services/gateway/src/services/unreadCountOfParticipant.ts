import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import type { PrismaClient } from "@meeshy/shared/prisma/client";
import { readFloorOf } from './messaging/readFloor';
import { logger } from "../utils/logger";
import {
  CAPTURE_NOTICE_CANDIDATE_WHERE,
  hidingWithCaptureNotices,
  isCaptureNoticeCandidate,
  uncountedCaptureNotices,
} from "./messaging/captureNoticeVisibility";
import { applyPersonalHistoryHiding, provenPersonalHistoryHiding } from "./personalHistoryFilter";
import {
  unreadCountMeasured,
  unreadCountUnproven,
  type MeasuredUnreadCount,
} from "./unreadVerdict";

/**
 * Les avis de capture de la fenêtre qui ne comptent pas pour ce participant
 * (#9630) — tous, sauf ceux qui nomment un de SES messages. Une fenêtre sans
 * avis ne coûte qu'une lecture indexée qui ne rend rien, et laisse la requête
 * de compte identique à l'octet près.
 */
async function uncountedCaptureNoticesIn(
  prisma: PrismaClient,
  window: Record<string, unknown>,
  participantId: string
): Promise<{ readonly proven: boolean; readonly ids: string[] }> {
  const candidates = (await prisma.message.findMany({
    where: { ...window, ...CAPTURE_NOTICE_CANDIDATE_WHERE },
    select: { id: true, messageSource: true, messageType: true, expiresAt: true },
  })) as Array<{ id: string; messageSource?: string | null; messageType?: string | null; expiresAt?: Date | null }>;
  const ids = candidates.filter(isCaptureNoticeCandidate).map((row) => row.id);
  // Ce RELEVÉ-ci propage : il n'est pas gardé, donc sa panne atteint le `catch`
  // de `measureUnreadCount`, qui dit déjà honnêtement « je n'ai pas compté ».
  // C'est la lecture SUIVANTE — celle qui QUALIFIE chaque avis — qui avalait la
  // sienne, et dont le verdict remonte maintenant (#20939).
  const notices = await uncountedCaptureNotices(prisma, ids);
  return { proven: notices.proven, ids: [...notices.uncountedFor(participantId)] };
}

/**
 * Calcule le nombre de messages non lus dans une conversation pour un participant.
 *
 * The unread count is computed FRESH on every call — the cursor's
 * denormalized `unreadCount` field is intentionally ignored because it
 * is only updated on `markAsRead` / `markAsReceived` and never on new
 * message creation. Trusting it produced wildly inflated counts (e.g.
 * 75 for users who had read everything) by silently falling back to a
 * "count all historical messages from others" path.
 *
 * Accepts either a `Participant.id` OR a `User.id` for backwards
 * compatibility with callers that previously passed the room target
 * (`participant.userId || participant.id`). The participant is resolved
 * internally; the senderId-equality check uses the resolved
 * `Participant.id`, not the user-provided identifier.
 *
 * Counting floor: `cursor.lastReadMessageCreatedAt` (the chronological
 * position of the read cursor) → `cursor.lastReadAt` (legacy rows) →
 * `participant.joinedAt`. The position — not the wall-clock `lastReadAt`,
 * which is `now` after an exact partial-prefix read — keeps skipped
 * messages counted (design lecture-exacte §3 : « le badge reste haut »).
 * A new participant therefore sees only messages received since they
 * joined, NOT the entire historical backlog of the conversation.
 *
 * The count is also narrowed by the reader's PERSONAL hiding — the messages
 * they removed from their own view, and the history they cleared. A badge
 * counting messages the list refuses to show is a badge scrolling cannot put
 * out: there is nothing left to scroll.
 *
 * That hiding is read through the door that SERVES AND SAYS IT (#20873):
 * `provenPersonalHistoryHiding`. The courtesy door degrades to « this reader
 * hides nothing », a perfectly good answer for a surface that SERVES a
 * conversation and a lie for one that COUNTS it — the tally then comes out
 * over-counted by everything the reader removed from their own view, and
 * `complete: true` certifies it.
 *
 * The count is still SERVED in that case, because `readUnreadCount` — the
 * projection below — feeds REST readers that have no way to be silent, and a
 * zero there is the collant direction #20825 exists to close. What changes is
 * `complete: false`: the five emitters of `conversation:unread-updated`, which
 * both clients copy authoritatively, withhold the badge instead of pushing it.
 */
export async function measureUnreadCount(
  prisma: PrismaClient,
  participantIdOrUserId: string,
  conversationId: string
): Promise<MeasuredUnreadCount> {
  try {
    // First attempt: treat the caller's id as a Participant.id directly.
    // This is the common path for anonymous users and for callers that
    // already resolved to a participant.
    let cursor = await prisma.conversationReadCursor.findUnique({
      where: {
        conversation_participant_cursor: {
          participantId: participantIdOrUserId,
          conversationId,
        },
      },
    });

    // Resolve the actual Participant row. The cursor lookup may have
    // missed because the caller passed a User.id rather than the
    // Participant.id — try resolving via either column.
    const participant = await prisma.participant.findFirst({
      where: {
        conversationId,
        isActive: true,
        OR: [
          { id: participantIdOrUserId },
          { userId: participantIdOrUserId },
        ],
      },
      select: { id: true, userId: true, joinedAt: true },
    });

    if (!participant) {
      // Unknown participant in this conversation — refuse to fall back
      // to a "count everything from others" sweep. Le repli d'affichage
      // reste zéro ; ce qui change (#20825) est qu'il ne se fait plus passer
      // pour une mesure. Un appelant qui vient d'écrire le curseur de CE
      // participant et ne le retrouve pas tient une ANOMALIE, jamais la preuve
      // que le lecteur a tout lu — et le seul émetteur de ce chemin recopie un
      // champ que les deux clients appliquent autoritairement.
      return unreadCountUnproven();
    }

    // If the first lookup missed and the resolved Participant.id differs
    // from what the caller passed, retry the cursor lookup with the
    // correct id.
    if (!cursor && participant.id !== participantIdOrUserId) {
      cursor = await prisma.conversationReadCursor.findUnique({
        where: {
          conversation_participant_cursor: {
            participantId: participant.id,
            conversationId,
          },
        },
      });
    }

    // Plancher = la loi (`messaging/readFloor.ts`), pas l'idiome (#19299).
    // Compter `createdAt > lastReadAt` déclarerait lus les messages sautés — le
    // badge tomberait à 0 (design lecture-exacte §3 : « le badge reste haut »).
    //
    // Les deux `findUnique` ci-dessus ne portent AUCUN `select` : ils ramènent
    // la ligne entière, donc l'exigence de type de `ReadFloorCursor` n'avait
    // rien à attraper ici — c'est un site où la discipline tenait pour une
    // raison qui n'est pas la discipline. Le troisième terme (`joinedAt`) reste
    // au site : il n'appartient pas au curseur, il appartient au COMPTAGE.
    const floor: Date | null = readFloorOf(cursor) ?? participant.joinedAt ?? null;

    const window = {
      conversationId,
      deletedAt: null, AND: [messageLifetimeOpen()],
      senderId: { not: participant.id },
      ...(floor ? { createdAt: { gt: floor } } : {}),
    };

    const [personalHiding, uncounted] = await Promise.all([
      provenPersonalHistoryHiding(prisma, { userId: participant.userId, conversationId }),
      uncountedCaptureNoticesIn(prisma, window, participant.id),
    ]);

    const count = await prisma.message.count({
      where: applyPersonalHistoryHiding(window, hidingWithCaptureNotices(personalHiding.value, uncounted.ids)),
    });

    // Le compte voyage dans les DEUX cas ; seul le verdict change. Et il faut
    // les DEUX lectures auxiliaires : le masquage personnel (#20873) et la
    // qualification des avis de capture (#20939) — un verdict n'est pas plus
    // honnête que la plus faible des lectures qui le composent.
    return personalHiding.proven && uncounted.proven
      ? unreadCountMeasured(count)
      : unreadCountUnproven(count);
  } catch (error) {
    logger.error("[MessageReadStatus] Error getting unread count", error);
    return unreadCountUnproven();
  }
}

/**
 * La PROJECTION d'affichage de `measureUnreadCount` — le nombre seul.
 *
 * Une ligne, dérivée de la loi, au site unique (cf. `computeUnreadCounts`).
 * Pour les lectures REST qui rendent un entier et n'ont rien à dire d'une
 * ignorance ; **jamais pour un émetteur de `conversation:unread-updated`**.
 */
export async function readUnreadCount(
  prisma: PrismaClient,
  participantIdOrUserId: string,
  conversationId: string
): Promise<number> {
  return (await measureUnreadCount(prisma, participantIdOrUserId, conversationId)).count;
}
