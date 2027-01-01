/**
 * LE LECTEUR D'UNE PAGE DE LISTE, et ce que ses participations disent de lui : son rang, son arrivée, sa demande en
 * attente, et le plancher d'historique de chaque conversation. Une lecture groupée pour la page.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { canViewExactMemberCount } from '@meeshy/shared/utils/member-visibility';
import type { UnifiedAuthContext } from '../../../middleware/auth';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloorsOrFail } from '../../../services/historyFloor';
import { servedMessageRequest, type ServedMessageRequest } from '../../../services/messaging/messageRequests';
import type { ConversationListRow } from '../core-selects';

export type ListRowReader = {
  readonly authContext: UnifiedAuthContext;
  /** `User.id` pour un compte, `Participant.id` pour un invité de lien (`utils/access-control.ts`). */
  readonly viewerId: string;
  /** Le rang du lecteur dans chaque conversation de son périmètre. */
  readonly roleIn: ReadonlyMap<string, string | null | undefined>;
  /** Les connexions vivantes de la passerelle : la base peut être en retard sur elles. */
  readonly presenceChecker?: { readonly isOnline: (id: string) => boolean };
};

export const isGuestReader = ({ authContext }: ListRowReader): boolean => authContext.type === 'anonymous';

/** Le plafond « 199+ » (#10205) : la même réponse borne la lecture de l'effectif et le chiffre servi. */
export const seesExactMemberCount = ({ authContext, roleIn }: ListRowReader) => (conversationId: string): boolean =>
  canViewExactMemberCount({
    platformRole: authContext.registeredUser?.role ?? null,
    conversationRole: roleIn.get(conversationId) ?? null,
  });

/** Les participations actives du lecteur dans la page, avec ce qu'il faut pour borner son historique. */
const readSeats = (prisma: PrismaClient, conversationIds: readonly string[], reader: ListRowReader) =>
  prisma.participant.findMany({
    where: {
      conversationId: { in: [...conversationIds] },
      isActive: true,
      ...(isGuestReader(reader) ? { id: reader.viewerId } : { userId: reader.viewerId }),
    },
    select: { id: true, conversationId: true, type: true, leftAt: true, bannedAt: true, messageRequestAt: true, messageRequestRisk: true, messageRequestFromId: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT },
  });

type SeatRow = Awaited<ReturnType<typeof readSeats>>[number];

export type ReaderSeats = {
  readonly rows: readonly SeatRow[];
  /** Le `Participant.id` du lecteur par conversation, tel que sa participation active le dit. */
  readonly participantIdIn: (conversationId: string) => string | undefined;
  readonly historyFloors: ReadonlyMap<string, Date>;
  /** Un plancher ILLISIBLE retire l'aperçu plutôt que de le servir sans borne. */
  readonly unreadableFloors: ReadonlySet<string>;
};

export async function loadReaderSeats(
  prisma: PrismaClient,
  conversationIds: readonly string[],
  reader: ListRowReader,
): Promise<ReaderSeats> {
  const rows = reader.viewerId && conversationIds.length > 0 ? await readSeats(prisma, conversationIds, reader) : [];
  const { floors, unreadableConversationIds } = await loadHistoryFloorsOrFail(prisma, rows);
  const participantIds = new Map(rows.map((row) => [row.conversationId, row.id] as const));
  return {
    rows,
    participantIdIn: (conversationId) => participantIds.get(conversationId),
    historyFloors: floors,
    unreadableFloors: new Set(unreadableConversationIds),
  };
}

export type ReaderStanding = {
  readonly participantId: string;
  readonly role: string;
  readonly joinedAt: Date | null;
  readonly request: ServedMessageRequest | null;
};

const standingAmongMembers = (row: ConversationListRow, reader: ListRowReader): ReaderStanding | null => {
  const isGuest = isGuestReader(reader);
  const own = row.participants.find((p) => (isGuest ? p.id === reader.viewerId : p.userId === reader.viewerId));
  if (!own) return null;
  return { participantId: own.id, role: own.role, joinedAt: own.joinedAt, request: isGuest ? null : servedMessageRequest(own) };
};

/**
 * Ce que le lecteur est dans chaque conversation : sa ligne parmi les cinq membres servis, sinon celle de ses propres
 * participations. Hors des cinq premiers, sa demande se sert aussi depuis cette ligne — notamment une demande de
 * groupe déjà répondue, qui garde sa provenance jusqu'à « Accepter » (#14681).
 */
export function resolveReaderStandings(
  rows: readonly ConversationListRow[],
  seats: ReaderSeats,
  reader: ListRowReader,
): ReadonlyMap<string, ReaderStanding> {
  if (!reader.viewerId) return new Map();
  const ownSeats = new Map(seats.rows.map((seat) => [seat.conversationId, seat] as const));
  return new Map(rows.flatMap((row) => {
    const seat = ownSeats.get(row.id);
    const standing = standingAmongMembers(row, reader)
      ?? (seat ? { participantId: seat.id, role: seat.role, joinedAt: seat.joinedAt, request: isGuestReader(reader) ? null : servedMessageRequest(seat) } : null);
    return standing ? [[row.id, standing] as const] : [];
  }));
}
