/**
 * La section `contacts` de `GET /me/export` : les conversations du compte et ceux qui les partagent.
 *
 * Une page tient 10 000 conversations et ne suit pas `limit`, comme `messages` : un client qui ne lit qu'une page garde
 * celles qu'il recevait. La suite se demande à `nextOffset` (#26460).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ExportSection } from './export-sections';

export const CONTACTS_LIMIT = 10_000;

const CONTACT_CONVERSATION_SELECT = {
  conversationId: true,
  role: true,
  joinedAt: true,
  conversation: {
    select: {
      title: true,
      type: true,
      participants: { where: { isActive: true }, select: { userId: true, displayName: true, type: true } },
    },
  },
} as const;

export async function exportContacts(prisma: PrismaClient, userId: string, offset: number): Promise<ExportSection<object> & { readonly nextOffset: number | null }> {
  const where = { userId, type: 'user', isActive: true };
  const seats = await prisma.participant.findMany({
    where,
    select: CONTACT_CONVERSATION_SELECT,
    orderBy: { id: 'asc' },
    take: CONTACTS_LIMIT,
    skip: offset,
  });
  const reached = offset + seats.length;
  // Une première page incomplète a tout lu : le total est connu sans le demander.
  const total = offset === 0 && seats.length < CONTACTS_LIMIT ? reached : await prisma.participant.count({ where });
  const hasMore = seats.length > 0 && reached < total;
  return { items: seats.map((seat) => contactOf(seat, userId)), total, hasMore, nextOffset: hasMore ? reached : null };
}

type Seat = {
  readonly conversationId: string;
  readonly role: string;
  readonly joinedAt: Date;
  readonly conversation: {
    readonly title: string | null;
    readonly type: string;
    readonly participants: readonly { readonly userId: string | null; readonly displayName: string; readonly type: string }[];
  };
};

const contactOf = (seat: Seat, userId: string) => ({
  conversationId: seat.conversationId,
  conversationName: seat.conversation.title,
  conversationType: seat.conversation.type,
  role: seat.role,
  joinedAt: seat.joinedAt,
  participants: seat.conversation.participants
    .filter((member) => member.userId !== userId)
    .map((member) => ({ displayName: member.displayName, type: member.type })),
});
