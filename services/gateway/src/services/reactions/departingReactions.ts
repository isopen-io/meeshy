import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { eraseCountedReactions } from './reactionCounters';

const PARTICIPANTS_PER_READ = 500;

type DepartingRow = { readonly id: string; readonly messageId: string; readonly emoji: string };

/**
 * Efface les réactions de participants que l'on s'apprête à supprimer, en les
 * retirant du compte de leurs messages : la cascade de la suppression, elle,
 * emporte les lignes sans rien décompter.
 */
export async function eraseReactionsOfDeparting(prisma: PrismaClient, participantIds: readonly string[]): Promise<void> {
  if (participantIds.length === 0) return;
  const rows = await prisma.reaction.findMany({
    where: { participantId: { in: participantIds.slice(0, PARTICIPANTS_PER_READ) } },
    select: { id: true, messageId: true, emoji: true },
  });
  for (const group of byMessageAndEmoji(rows)) {
    const { messageId, emoji } = group[0]!;
    await eraseCountedReactions(prisma, { collection: 'Message', id: messageId, emoji }, () =>
      prisma.reaction.deleteMany({ where: { id: { in: group.map(({ id }) => id) } } }));
  }
  await eraseReactionsOfDeparting(prisma, participantIds.slice(PARTICIPANTS_PER_READ));
}

const byMessageAndEmoji = (rows: readonly DepartingRow[]): readonly (readonly DepartingRow[])[] => [
  ...rows
    .reduce((groups, row) => {
      const key = `${row.messageId}:${row.emoji}`;
      return groups.set(key, [...(groups.get(key) ?? []), row]);
    }, new Map<string, readonly DepartingRow[]>())
    .values(),
];
