/**
 * LES SANGS D'UN SUJET DANS UNE CONVERSATION (#25217) — vers qui part une trace
 * RETENUE quand son audience nominale est la room d'une conversation : la
 * présence dans la conversation (`ConversationViewingHandler`) et le média
 * consulté en direct (`POST /attachments/:id/status`).
 *
 * « La configuration fantôme ne s'applique pas au Sang. » La décision est celle
 * de `bloodBondedAmong` (lien RÉEL accordé des deux côtés, aucun blocage,
 * comptes utilisables ; l'âge n'y entre pas, #25223), sur les seuls
 * participants VIVANTS de la conversation (`scanLiveParticipants`). Le SUJET
 * doit l'être aussi : un compte parti ou banni n'est nommé à personne. Sa ligne
 * vient dans la même lecture que celles de ses Sangs.
 *
 * Coût, indépendant de la taille de la conversation : les liens de Sang
 * STOCKÉS du sujet d'abord (`liensStockesAuMoins`, un sur-ensemble des Sangs
 * effectifs), puis la participation de ces seuls comptes, puis la loi. Un sujet
 * sans lien de Sang stocké s'arrête à la première lecture.
 *
 * FERMÉ : toute lecture qui lève, ou une participation tronquée, rend personne
 * — la trace reste retenue, jamais elle ne part vers la room.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { liensStockesAuMoins } from '../friendship';
import { scanLiveParticipants } from '../../socketio/conversationAudienceRooms';
import { bloodBondedAmong, type BloodBondDb } from './bloodBond';

export type ConversationBloodDb = BloodBondDb & Pick<PrismaClient, 'participant'>;

export type ConversationBloodQuery = {
  readonly subjectUserId: string | null | undefined;
  readonly conversationId: string;
  readonly onError: (error: unknown) => void;
};

type LiveRow = { readonly userId: string | null };

const NONE: ReadonlySet<string> = new Set();

export async function conversationBloodReaders(
  prisma: ConversationBloodDb,
  query: ConversationBloodQuery,
): Promise<ReadonlySet<string>> {
  const subject = query.subjectUserId;
  if (!subject) return NONE;
  const stored = await liensStockesAuMoins(prisma, subject, 'BLOOD').catch((error: unknown) => {
    query.onError(error);
    return [] as readonly string[];
  });
  if (stored.length === 0) return NONE;
  const scan = await scanLiveParticipants<LiveRow>(prisma, query.conversationId, { userId: true }, {
    narrowing: [{ userId: { in: [...stored, subject] } }],
    onError: query.onError,
    scanLabel: 'trace-blood',
  });
  if (!scan.complete) return NONE;
  const live = scan.rows.flatMap((row) => (row.userId ? [row.userId] : []));
  if (!live.includes(subject)) return NONE;
  return bloodBondedAmong(prisma, { anchorUserId: subject, otherUserIds: live });
}
