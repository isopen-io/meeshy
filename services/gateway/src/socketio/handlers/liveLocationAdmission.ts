/**
 * Ce qu'une conversation doit être pour qu'une coordonnée EN CLAIR y paraisse.
 *
 * Deux refus, lus sur UNE ligne :
 *
 * - **la clôture** (cycles 70/71/72) — même prédicat que les quatre portes
 *   d'entrée. Le `select` demande les DEUX colonnes : `isConversationClosed`
 *   accepte une ligne qui n'en porte qu'une, si bien qu'en retirer une compile —
 *   et laisse passer les fils fermés par l'ancien `leave.ts`, qui n'ont
 *   qu'`isActive: false` ;
 * - **le bout en bout** (#13365) — la position en direct est un lieu EN CLAIR
 *   que le serveur lit et relaie. Dans une conversation `e2ee`, le serveur ne
 *   voit jamais le clair (#9224) : le lieu y est refusé sous le code et le
 *   message que les clients savent déjà dire pour un lieu en clair.
 *
 * Le démarrage d'un partage ET la mise à jour d'une session inconnue lisent
 * cette loi : une session qu'aucun démarrage n'a admise (redémarrage, ou client
 * qui n'a jamais démarré) ne la contourne pas en n'envoyant que des points.
 *
 * Une ligne ABSENTE est admise : l'appartenance, vérifiée avant, est la preuve
 * que le fil existe, et une lecture qui ne conclut pas lève plutôt que de
 * rendre `null` — l'appelant échoue alors fermé.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isConversationClosed } from '../../services/messaging/conversationWriteAdmission';
import {
  E2EE_PLAINTEXT_LOCATION_REFUSAL_MESSAGE,
  E2EE_PLAINTEXT_REFUSED,
  isEndToEndMode,
} from '../../services/messaging/e2eePlaintextAdmission';

export type LiveLocationRefusal = { readonly error: string; readonly code?: string };

/** `refusal` nul = admis ; le type sert la règle des 13-17 ans (#9927) sans seconde lecture. */
export type LiveLocationAdmission = {
  readonly refusal: LiveLocationRefusal | null;
  readonly conversationType: string | undefined;
};

export const CONVERSATION_CLOSED_REFUSAL = 'Conversation is closed';

export async function admitLiveLocationIn(
  prisma: Pick<PrismaClient, 'conversation'>,
  conversationId: string,
): Promise<LiveLocationAdmission> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { isActive: true, closedAt: true, type: true, encryptionMode: true },
  });
  const conversationType = conversation?.type ?? undefined;
  if (isConversationClosed(conversation)) {
    return { refusal: { error: CONVERSATION_CLOSED_REFUSAL }, conversationType };
  }
  if (isEndToEndMode(conversation?.encryptionMode)) {
    return { refusal: { error: E2EE_PLAINTEXT_LOCATION_REFUSAL_MESSAGE, code: E2EE_PLAINTEXT_REFUSED }, conversationType };
  }
  return { refusal: null, conversationType };
}
