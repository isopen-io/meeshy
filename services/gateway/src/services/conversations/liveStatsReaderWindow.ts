/**
 * **LA FENÊTRE QU'UN LECTEUR A LE DROIT DE VOIR dans `conversation:stats`**
 * (#19573) — la même porte que `GET /conversations/:id/stats`, posée sur
 * l'émission temps réel.
 *
 * La route REST pose deux questions avant de servir un agrégat : le lien par
 * lequel le lecteur est entré est-il ÉCHU (la porte), et depuis quand a-t-il le
 * droit de lire (le plancher, #17076). L'événement poussé à la jonction ne
 * posait que le contrôle d'appartenance : un inscrit admis par un lien
 * `allowViewHistory: false`, ou dont le lien a expiré, recevait à chaque
 * ouverture le volume total de messages par langue, y compris d'avant son
 * arrivée et d'après l'expiration — ce que la route lui refuse.
 *
 * Les helpers sont CEUX de la route (`readerShareLinkHasExpired`,
 * `loadReaderHistoryFloor`, `loadPersonalHistoryHiding`) : un second énoncé de
 * la règle dériverait. Ils PROPAGENT leurs erreurs — une porte illisible n'est
 * pas une porte ouverte — et l'appelant n'émet rien.
 *
 * `conversationId` est TOUJOURS l'ObjectId résolu, jamais le littéral `meeshy` :
 * la conversation globale a une ligne `Participant` par inscrit ordinaire
 * (`canViewHistory: false`, donc planchéisé à son `joinedAt`), et la rejoindre par
 * son littéral ne doit pas ouvrir ce que l'ObjectId ferme.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { loadReaderHistoryFloorVerdict, type HistoryReader } from '../historyFloor';
import { readerShareLinkHasExpired } from '../shareLinkReadGate';
import {
  loadPersonalHistoryHiding,
  NO_PERSONAL_HIDING,
  type PersonalHistoryHiding,
} from '../personalHistoryFilter';

export type LiveStatsWindow =
  /** La porte est fermée : rien n'est émis. */
  | { readonly kind: 'closed' }
  /** Aucun plancher : l'agrégat de toute la conversation est celui du lecteur. */
  | { readonly kind: 'whole' }
  /** Un plancher : les compteurs d'HISTORIQUE se calculent sur sa fenêtre. */
  | { readonly kind: 'floored'; readonly floor: Date; readonly hiding: PersonalHistoryHiding };

const WHOLE: LiveStatsWindow = { kind: 'whole' };
const CLOSED: LiveStatsWindow = { kind: 'closed' };

export async function resolveLiveStatsWindow(
  prisma: Pick<PrismaClient, 'participant' | 'conversationShareLink' | 'userConversationPreferences' | 'userMessageDeletion'>,
  params: { readonly conversationId: string; readonly reader: HistoryReader | null },
): Promise<LiveStatsWindow> {
  const { conversationId, reader } = params;
  // Une porte qui ne sait pas QUI lit n'ouvre pas : sans lecteur, aucune des
  // deux questions (lien échu, plancher) n'a de réponse, et « tout » est
  // précisément ce qu'elle refuse à un lecteur à plancher.
  if (!reader) return CLOSED;

  if (await readerShareLinkHasExpired(prisma, { conversationId, reader })) return CLOSED;

  // La jonction a admis le lecteur par une ligne ACTIVE ; si elle a disparu
  // depuis (départ, retrait), « aucun plancher » servirait l'agrégat entier à
  // un membre à plancher : la porte se ferme.
  const verdict = await loadReaderHistoryFloorVerdict(prisma, { conversationId, reader });
  if (verdict.kind === 'no-active-row') return CLOSED;
  const floor = verdict.floor;
  if (!floor) return WHOLE;

  const hiding = await loadPersonalHistoryHiding(prisma as PrismaClient, {
    userId: reader.kind === 'user' ? reader.userId : null,
    conversationId,
  });
  return { kind: 'floored', floor, hiding: hiding ?? NO_PERSONAL_HIDING };
}
