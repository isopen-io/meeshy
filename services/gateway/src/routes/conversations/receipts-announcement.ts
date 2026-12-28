/**
 * Ce qu'un accusé écrit annonce à sa conversation (#26650).
 *
 * Une version installée d'iOS ou d'Android acquitte chaque message reçu et chaque ouverture de fil, même quand la
 * passerelle l'a déjà fait pour elle. Un accusé qui n'a rien changé n'apprend rien aux autres : il ne se diffuse pas,
 * sauf si le premier a été retenu ou perdu (`owedReceipts`) ; il part alors à sa place.
 * Le lecteur, lui, garde le recalage de sa pastille : une lecture peut avoir été écrite sans lui être dite.
 */
import { broadcastReadStatus } from '../../socketio/broadcastReadStatus';
import { oweReceipt, owedReceipt, type AnnouncedReceipt } from '../../socketio/owedReceipts';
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

type ReceiptIdentity = Pick<WrittenReceipt, 'type' | 'conversationId' | 'participantId'>;

const announced = ({ type, conversationId, participantId }: ReceiptIdentity): AnnouncedReceipt => ({
  type: type === 'read' ? 'read' : 'received',
  conversationId,
  participantId,
});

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

const namesSeveral = (receipt: WrittenReceipt): boolean => (namedBy(receipt)?.length ?? 0) > 1;

/**
 * Les autres attendent-ils encore ce que cet accusé peut leur dire ? Un partage toujours coupé le garde muet, et un
 * accusé qui ne nomme aucun message de plus n'apprend rien de ceux qui n'ont pas été nommés.
 */
async function isOwed({ privacyPreferencesService }: ReceiptContext, receipt: WrittenReceipt): Promise<boolean> {
  const debt = owedReceipt(announced(receipt));
  if (debt === 'withheld') return privacyPreferencesService.shouldShowReadReceipts(receipt.userId, receipt.isAnonymous);
  if (debt === 'unnamed') return namesSeveral(receipt);
  return debt === 'failed';
}

/** Une écriture qui lève a pu graver avant de tomber : le renvoi ne trouvera plus rien à graver, et l'annoncera. */
export async function writingReceipt(receipt: ReceiptIdentity, write: () => Promise<number>): Promise<number> {
  try {
    return await write();
  } catch (error) {
    oweReceipt(announced(receipt), 'failed');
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
  const leavesSomeUnnamed = !namesSeveral(receipt) && (receipt.markedCount > 1 || owedReceipt(announced(receipt)) === 'unnamed');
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
        unchanged: !(await isOwed(ctx, receipt)) && (await changedNothing(ctx, receipt)),
      }
    );
    if (leavesSomeUnnamed && !owedReceipt(announced(receipt))) oweReceipt(announced(receipt), 'unnamed');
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
  const receipt: WrittenReceipt = { ...reader, type: 'received', markedCount, startedAt };
  if (markedCount > 0 || (await isOwed(ctx, receipt))) await announceReceipt(ctx, receipt);
}
