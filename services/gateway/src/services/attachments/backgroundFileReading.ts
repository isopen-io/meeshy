/**
 * QUI LIT LE FICHIER D'UN FOND (#26356) — une pièce marquée `wallpaperConversationId`
 * qu'aucun message ne porte :
 *
 *   - qui l'a envoyée, toujours, où qu'en soit sa participation ;
 *   - les membres vivants de la conversation marquée, invités compris, tant que son fond
 *     commun désigne CETTE pièce. Un fond n'est pas un message : il se voit de tous les
 *     membres, quel que soit leur plancher d'historique.
 *
 * Tout le reste se refuse de la même façon : un ancien fond commun, le fond personnel d'un
 * autre, un membre parti ou banni, un invité dont le lien est mort, un étranger, une
 * conversation supprimée pour tous, un réglage illisible, une pièce sans marque. Une pièce
 * ENVOYÉE ne se juge pas ici : son message la gouverne (`attachmentReadVerdict.ts`), même
 * quand le fond commun la désigne.
 */
import type { FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isMediaBackground, readSharedBackground } from '@meeshy/shared/types/conversation-appearance';
import { ADMITTED_FILE_READER_WHERE, LINKED_READER_SELECT, withoutDeadShareLinks } from './fileReaderAdmission';

export const BACKGROUND_FILE_SELECT = { id: true, messageId: true, uploadedBy: true, wallpaperConversationId: true } as const;

export type BackgroundFile = {
  readonly id: string;
  readonly messageId: string | null;
  readonly uploadedBy: string;
  readonly wallpaperConversationId: string | null;
};

/** Un compte par sa session ; un invité, ou le lecteur d'une adresse signée, par sa participation. */
export type BackgroundFileReader = { readonly userId: string } | { readonly participantId: string };

/** La participation sous laquelle ce fichier se lit — celle qu'une adresse signée nomme ; `null` : son expéditeur n'en a plus. */
export type BackgroundFileReading = { readonly participantId: string | null };

export type BackgroundFilePrisma = Pick<PrismaClient, 'conversation' | 'participant' | 'conversationShareLink'>;

export type BackgroundFileQuestion = { readonly file: BackgroundFile; readonly reader: BackgroundFileReader; readonly now: Date };

/** Un dépôt marqué, porté par aucun message : le seul fichier que cette loi juge. */
export const isBackgroundFile = (file: { readonly messageId?: string | null; readonly wallpaperConversationId?: string | null }): boolean =>
  !file.messageId && Boolean(file.wallpaperConversationId);

/** Le lecteur d'une requête. Un invité se reconnaît AVANT son `userId`, qui porte chez lui l'identifiant de sa participation. */
export function backgroundReaderOf(request: FastifyRequest): BackgroundFileReader | null {
  const { authContext } = request as unknown as { authContext?: { isAuthenticated?: boolean; isAnonymous?: boolean; userId?: string; participantId?: string } };
  if (!authContext?.isAuthenticated) return null;
  if (authContext.isAnonymous) return authContext.participantId ? { participantId: authContext.participantId } : null;
  return authContext.userId ? { userId: authContext.userId } : null;
}

const seatWhere = (reader: BackgroundFileReader) => ('participantId' in reader ? { id: reader.participantId } : { userId: reader.userId });

async function senderReading(prisma: BackgroundFilePrisma, { file, reader }: BackgroundFileQuestion): Promise<BackgroundFileReading | null> {
  if (!file.uploadedBy || ('userId' in reader && reader.userId !== file.uploadedBy)) return null;
  const seat = await prisma.participant.findFirst({
    where: { ...seatWhere(reader), userId: file.uploadedBy, conversationId: file.wallpaperConversationId },
    select: { id: true },
  });
  if (seat) return { participantId: seat.id };
  return 'userId' in reader ? { participantId: null } : null;
}

/** La pièce que le fond commun d'une conversation désigne ; `null` si elle a été supprimée pour tous (#14643) : plus rien d'elle ne se lit. */
export async function currentSharedBackgroundFile(prisma: Pick<PrismaClient, 'conversation'>, conversationId: string): Promise<string | null> {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { sharedBackground: true, deletedAt: true } });
  const current = conversation && !conversation.deletedAt ? readSharedBackground(conversation.sharedBackground) : null;
  return current !== null && isMediaBackground(current) ? current.attachmentId : null;
}

async function memberReading(prisma: BackgroundFilePrisma, { file, reader, now }: BackgroundFileQuestion): Promise<BackgroundFileReading | null> {
  const conversationId = file.wallpaperConversationId;
  if ((await currentSharedBackgroundFile(prisma, conversationId)) !== file.id) return null;
  const found = await prisma.participant.findFirst({
    where: { ...seatWhere(reader), conversationId, ...ADMITTED_FILE_READER_WHERE },
    select: { id: true, userId: true, ...LINKED_READER_SELECT },
  });
  const [member] = found ? await withoutDeadShareLinks(prisma, [found], now) : [];
  return member ? { participantId: member.id } : null;
}

/** `null` : ce lecteur ne lit pas ce fichier. */
export async function readingOfBackgroundFile(prisma: BackgroundFilePrisma, question: BackgroundFileQuestion): Promise<BackgroundFileReading | null> {
  const { file, reader } = question;
  // Prisma IGNORE un critère indéfini : un lecteur sans identité deviendrait « le premier membre venu ».
  if (!isBackgroundFile(file) || !('participantId' in reader ? reader.participantId : reader.userId)) return null;
  return (await senderReading(prisma, question)) ?? memberReading(prisma, question);
}
