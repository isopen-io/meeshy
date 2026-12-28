import type { Prisma } from '@meeshy/shared/prisma/client';

/** Ce que le compte des non-lus lit d'une participation du lecteur. Sans dépendance : un producteur de push l'importe sans charger le comptage. */
export const READER_PARTICIPATION_SELECT = { id: true, userId: true, conversationId: true, joinedAt: true, bannedAt: true } as const;
export type ReaderParticipation = Prisma.ParticipantGetPayload<{ select: typeof READER_PARTICIPATION_SELECT }>;
