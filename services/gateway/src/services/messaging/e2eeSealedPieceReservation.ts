/**
 * Rattache les blobs chiffrés sur l'appareil à leur message DANS la transaction
 * qui l'écrit avec ses enveloppes (#10789, `createMessageWithEnvelopes`).
 *
 * Le rattachement est conditionnel : le blob doit être encore libre
 * (`messageId` nul ou absent) et chiffré de bout en bout. Deux envois du même
 * blob, un seul l'obtient. Qu'il en manque un et la transaction entière est
 * défaite — ni ligne, ni enveloppe, ni blob à moitié pris : rien n'a été remis
 * à un appareil, et le déposant garde ses blobs pour un nouvel envoi.
 *
 * Les écritures se suivent : une session MongoDB ne mène pas deux opérations à
 * la fois dans une transaction.
 */
import type { Message, Prisma } from '@meeshy/shared/prisma/client';
import { E2EE_ATTACHMENT_ERROR_CODES } from '@meeshy/shared/types/e2ee-attachment';
import { E2eeRelayRefusedError } from '../e2ee/e2ee-relay-errors';
import { unsetOrNull } from '../../utils/prisma-unset';

type CarrierMessage = Pick<Message, 'id'> & Partial<Pick<Message, 'isViewOnce' | 'isBlurred' | 'effectFlags'>>;

export async function reserveSealedPieces(
  db: Pick<Prisma.TransactionClient, 'messageAttachment'>,
  input: { readonly attachmentIds: readonly string[]; readonly message: CarrierMessage },
): Promise<void> {
  const { message } = input;
  for (const [rank, id] of [...new Set(input.attachmentIds)].entries()) {
    const reserved = await db.messageAttachment.updateMany({
      where: { id, encryptionMode: 'e2ee', ...unsetOrNull('messageId') },
      data: {
        messageId: message.id,
        rank,
        isViewOnce: message.isViewOnce === true,
        isBlurred: message.isBlurred === true,
        effectFlags: message.effectFlags ?? 0,
      },
    });
    if (reserved.count !== 1) {
      throw new E2eeRelayRefusedError(E2EE_ATTACHMENT_ERROR_CODES.INVALID, 400, 'Pièce jointe chiffrée refusée : elle part déjà avec un autre message');
    }
  }
}
