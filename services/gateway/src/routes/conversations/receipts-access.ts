/**
 * Qui a le DROIT de poser ou de lire un accusé — la résolution du lecteur, et
 * la forme de son refus.
 *
 * Extrait de `receipts.ts` (#20825), avec la LECTURE (`./receipts-read`). Ce
 * module existe pour que les deux côtés — l'écriture et la lecture — partagent
 * la résolution sans se citer l'un l'autre : un cycle d'imports entre eux
 * serait la conséquence directe d'un découpage par TRANCHE au lieu d'un
 * découpage par RESPONSABILITÉ.
 */

import type { FastifyReply } from 'fastify';
import {
  type UnifiedAuthContext,
} from '../../middleware/auth';
import { resolveConversationId } from '../../utils/conversation-id-cache';
import { CONVERSATION_INTROUVABLE, refuserCommeIntrouvable, resolveCallerParticipant } from './utils/access-control';
import { historyReaderFromAuthContext, loadReaderHistoryFloor } from '../../services/historyFloor';
import {
  sendBadRequest,
  sendForbidden,
  sendNotFound,
} from '../../utils/response.js';
import {
  type ReceiptFailure,
  type ReceiptReader,
  type ReceiptContext,
} from './receipts-contracts';


export const failure = (status: 400 | 403 | 404, reason: string): ReceiptFailure =>
  ({ ok: false, status, reason });

/** Le seul site où un échec de garde devient une réponse HTTP. */
export function sendReceiptFailure(reply: FastifyReply, result: ReceiptFailure): void {
  if (result.status === 404 && result.reason === CONVERSATION_INTROUVABLE) return refuserCommeIntrouvable(reply);
  if (result.status === 404) return sendNotFound(reply, result.reason);
  if (result.status === 403) return sendForbidden(reply, result.reason);
  return sendBadRequest(reply, result.reason);
}

/**
 * La porte d'entrée COMMUNE des écritures et des lectures : conversation,
 * appartenance, plancher d'historique. Avant ce lot chacune des dix portes en
 * tenait sa version, et trois ne regardaient jamais le plancher.
 */
export async function resolveReceiptReader(
  ctx: ReceiptContext,
  authContext: UnifiedAuthContext,
  conversationRef: string
): Promise<ReceiptReader | ReceiptFailure> {
  const conversationId = await resolveConversationId(ctx.prisma, conversationRef);
  if (!conversationId) return failure(404, 'Conversation non trouvée');
  return resolveReceiptReaderFor(ctx, authContext, conversationId, conversationRef);
}

/**
 * La seule règle d'accès que `canAccessConversation` portait EN PLUS de
 * l'appartenance — ici SANS requête, puisqu'elle est pure. `mark-read` y passait
 * là où ses quatre sœurs ne consultaient que `resolveCallerParticipant` ; hors
 * `meeshy` les deux rendent le même verdict, au prix d'une lecture de plus. La
 * conversation GLOBALE, elle, n'admet AUCUN invité de lien — règle désormais
 * appliquée par les CINQ écritures : convergence vers la garde la plus FORTE.
 */
function globalConversationRefusesGuest(
  authContext: UnifiedAuthContext,
  conversationId: string,
  conversationRef?: string
): boolean {
  const isGlobal = conversationId === 'meeshy' || conversationRef === 'meeshy';
  if (!isGlobal) return false;
  return authContext?.isAnonymous === true || authContext?.type === 'anonymous';
}

/**
 * La même porte pour un appelant qui tient DÉJÀ un `Conversation.id` résolu —
 * l'adaptateur de `GET /messages/:messageId/read-status`, qui l'a lu sur la
 * ligne du message. `resolveConversationId` traduit un IDENTIFIANT (`"meeshy"`,
 * `mshy_…`) en ObjectId : il n'a rien à dire d'un ObjectId.
 */
export async function resolveReceiptReaderFor(
  ctx: ReceiptContext,
  authContext: UnifiedAuthContext,
  conversationId: string,
  conversationRef?: string
): Promise<ReceiptReader | ReceiptFailure> {
  if (globalConversationRefusesGuest(authContext, conversationId, conversationRef)) {
    return failure(403, 'Accès non autorisé à cette conversation');
  }

  const membership = await resolveCallerParticipant(ctx.prisma, authContext, conversationId);
  if (!membership) return failure(403, 'Accès non autorisé à cette conversation');

  let pending: Promise<Date | null> | undefined;
  return {
    ok: true,
    conversationId,
    membership,
    historyFloor: () => {
      pending ??= loadReaderHistoryFloor(ctx.prisma, {
        conversationId,
        reader: historyReaderFromAuthContext(authContext),
      });
      return pending;
    },
  };
}
