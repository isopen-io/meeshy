/**
 * Ce qu'un accusé écrit annonce à sa conversation (#26650).
 *
 * Une version installée d'iOS ou d'Android acquitte chaque message reçu et chaque ouverture de fil, même quand la
 * passerelle l'a déjà fait pour elle. Un accusé qui n'a rien changé n'apprend rien aux autres : il ne se diffuse pas,
 * sauf si le premier a été retenu ou perdu (`owedReceipts`) ; il part alors à sa place.
 * Le lecteur, lui, garde le recalage de sa pastille : une lecture peut avoir été écrite sans lui être dite.
 */
import { broadcastReadStatus } from '../../socketio/broadcastReadStatus';
import { maySayOwed, oweReceipt, type ReceiptReader } from '../../socketio/owedReceipts';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { ReceiptContext, ReceiptType } from './receipts-contracts';

const logger = enhancedLogger.child({ module: 'ReceiptAnnouncement' });

export type WrittenReceipt = {
  readonly type: ReceiptType;
  readonly conversationId: string;
  readonly participantId: string;
  readonly userId: string;
  readonly isAnonymous: boolean;
  /** Le lot VETTÉ que l'écriture a figé, quand l'accusé en nommait un. */
  readonly targeted?: readonly string[];
  /** Le nombre d'entrées que l'écriture a figées. */
  readonly markedCount: number;
  /** L'horloge de cette passerelle, prise juste avant l'écriture. */
  readonly startedAt: Date;
};

/**
 * Les messages que la diffusion nomme un par un ; sans eux, elle n'en nomme qu'un, le dernier du fil.
 *
 * G-5 (#7347, G-8) — le lot RÉELLEMENT figé par CETTE écriture (le VETTÉ de `vetReportedMessages`, jamais le lot brut
 * du client) : `broadcastReadStatus` en tire un résumé PAR message.
 *
 * #16961 — la forme suit l'ÉCRITURE, pas le mot de l'accusé, et `markFor` la décide : `read` et `delivered` figent les
 * ids vettés (le second par la FENÊTRE jusqu'à #20084) ; `received` fige le préfixe en une passe, donc ses seuls ids
 * rapportés diffuseraient MOINS que l'écrit — repli agrégé, par décision. Table : doc de `messageIds`.
 */
const namedBy = ({ type, targeted }: Pick<WrittenReceipt, 'type' | 'targeted'>): readonly string[] | undefined =>
  type === 'received' ? undefined : targeted;

/** Une écriture qui lève a pu graver avant de tomber : le renvoi ne trouvera plus rien à graver, et l'annoncera. */
export async function writingReceipt(reader: ReceiptReader, startedAt: Date, write: () => Promise<number>): Promise<number> {
  try {
    return await write();
  } catch (error) {
    oweReceipt(reader, 'failed', startedAt);
    throw error;
  }
}

/**
 * Rien de figé ne veut pas dire rien de changé : relire après « marquer non lu » avance le curseur sur des messages
 * déjà gravés lus. Le curseur date chacune de ses avances : une date d'avant l'écriture dit qu'il n'a pas bougé.
 * Illisible, il vaut « changé » : l'accusé se diffuse comme avant.
 */
async function changedNothing({ prisma }: ReceiptContext, receipt: WrittenReceipt): Promise<boolean> {
  if (receipt.markedCount !== 0) return false;
  try {
    const cursor = await prisma.conversationReadCursor.findUnique({
      where: {
        conversation_participant_cursor: { participantId: receipt.participantId, conversationId: receipt.conversationId },
      },
      select: { lastDeliveredAt: true, lastReadAt: true },
    });
    const advances = receipt.type === 'read' ? [cursor?.lastDeliveredAt, cursor?.lastReadAt] : [cursor?.lastDeliveredAt];
    return !advances.some((at) => at && at >= receipt.startedAt);
  } catch (error) {
    logger.warn('Curseur illisible après un accusé : il se diffuse', { conversationId: receipt.conversationId, error });
    return false;
  }
}

/** Best-effort : un accroc Socket.IO ne fait jamais échouer un marquage déjà écrit en base. */
export async function announceReceipt(ctx: ReceiptContext, receipt: WrittenReceipt): Promise<void> {
  try {
    await broadcastReadStatus(
      {
        io: ctx.io(),
        prisma: ctx.prisma,
        readStatusService: ctx.readStatusService,
        privacyPreferencesService: ctx.privacyPreferencesService,
        bridgeService: ctx.bridgeService,
      },
      {
        conversationId: receipt.conversationId,
        participantId: receipt.participantId,
        userId: receipt.userId,
        isAnonymous: receipt.isAnonymous,
        type: receipt.type === 'read' ? 'read' : 'received',
        messageIds: namedBy(receipt),
        unchanged: await changedNothing(ctx, receipt),
        written: { since: receipt.startedAt, count: receipt.markedCount },
      }
    );
  } catch (error) {
    logger.error('Erreur lors de la diffusion Socket.IO', error as Error);
  }
}

/**
 * Lire un fil le remet, et c'est l'écriture qui le dit : l'accusé que les versions installées postent à côté n'a plus
 * rien à annoncer quand la page est passée la première. Les versions récentes ne postent plus rien : c'est ici que
 * leur remise retenue ou perdue repart.
 */
export async function receiveOnReading(
  ctx: ReceiptContext,
  reader: Pick<WrittenReceipt, 'conversationId' | 'participantId' | 'userId' | 'isAnonymous'>
): Promise<void> {
  const startedAt = new Date();
  const markedCount = await ctx.readStatusService.markMessagesAsReceived(reader.participantId, reader.conversationId);
  if (markedCount === 0 && !(await maySayOwed(ctx.privacyPreferencesService, reader))) return;
  await announceReceipt(ctx, { ...reader, type: 'received', markedCount, startedAt });
}
