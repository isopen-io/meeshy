/**
 * **LE RÉGIME SE RELIT APRÈS L'ÉCRITURE** (#26064) — la course entre un envoi
 * et l'activation du chiffrement de bout en bout.
 *
 * L'admission lit le régime AVANT d'écrire (`admitSendUnderRegime`). Si
 * l'activation se valide entre les deux, la ligne naît lisible par le serveur
 * dans une conversation chiffrée. La relecture a donc lieu APRÈS l'écriture, et
 * AVANT tout effet : liaison des pièces, départ de l'audio, notification,
 * traduction, diffusion.
 *
 * Pourquoi cela suffit : l'activation est irréversible (`encryptionRegime.ts`)
 * et les deux écritures passent par le primaire. Soit la relecture voit
 * `e2ee`, et la ligne est effacée ; soit elle ne le voit pas, et la ligne était
 * validée avant l'activation — un clair d'AVANT, comme tout l'historique.
 *
 * Fail-closed : une relecture qui échoue deux fois ne prouve rien. La ligne est
 * effacée et l'envoi rendu REJOUABLE (`WrittenRegimeUnreadableError`) : l'auteur
 * garde son message, le serveur ne garde rien.
 *
 * La même lecture porte `deletedAt` (#14643) : l'envoi ne paie aucune requête
 * de plus que la relecture d'obsolescence qu'il faisait déjà.
 */
import type { Message, Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { unsetOrNull } from '../../utils/prisma-unset';
import { deleteMessageScopedRows, type MessageScopedPrisma } from './messageScopedRows';
import { E2eePlaintextRefusedError, isEndToEndMode } from './e2eePlaintextAdmission';

const logger = enhancedLogger.child({ module: 'writtenRegimeSettlement' });

export type WrittenMessageSettlement = 'stands' | 'obsoleted' | 'end-to-end';

/** La ligne rendue par `saveMessage` ; `conversationObsoleted` : née effacée (#14643), rien ne part. */
export type SavedMessage = Message & { readonly conversationObsoleted?: true };

/** Sous quelles identités l'expéditeur a pu téléverser : son compte, ou son participant s'il est invité. */
export const uploaderIdsOf = (message: { readonly senderId: string; readonly sender?: { readonly userId?: string | null } | null }): readonly string[] =>
  [message.sender?.userId, message.senderId].filter((id): id is string => typeof id === 'string');

/** La relecture du régime a échoué : la ligne est effacée, le même envoi rejoué aboutira. */
export class WrittenRegimeUnreadableError extends Error {
  constructor() {
    super('conversation regime unreadable after the write');
    this.name = 'WrittenRegimeUnreadableError';
  }
}

export const isWrittenRegimeUnreadable = (error: unknown): boolean => error instanceof WrittenRegimeUnreadableError;

type RegimePrisma = { readonly conversation: Pick<PrismaClient['conversation'], 'findUnique'> };

export type SettlementPrisma = MessageScopedPrisma & RegimePrisma & {
  readonly message: Pick<PrismaClient['message'], 'delete' | 'updateMany'>;
  readonly trackingLink: Pick<PrismaClient['trackingLink'], 'deleteMany'>;
  readonly messageAttachment: Pick<PrismaClient['messageAttachment'], 'findMany'>;
};

type WrittenState = { readonly encryptionMode?: string | null; readonly deletedAt?: Date | null } | null;

/** La conversation telle qu'elle est APRÈS l'écriture ; deux lectures au plus, puis `'unreadable'`. */
async function readWrittenState(prisma: RegimePrisma, conversationId: string): Promise<WrittenState | 'unreadable'> {
  const read = async () => prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { deletedAt: true, encryptionMode: true },
  });
  try {
    return await read().catch(read);
  } catch (error) {
    logger.error('conversation regime not re-read after a write', error as Error, { conversationId });
    return 'unreadable';
  }
}

/** Ce que l'envoi a pu laisser à côté de sa ligne : adresses suivies et fichiers téléversés, en clair. */
export type WrittenTraces = {
  readonly since: Date;
  /** Le texte réécrit (`m+<token>`) et la carte `metadata.trackingLinks`. */
  readonly processedContent: string;
  readonly trackingLinks?: readonly { readonly token: string }[];
  readonly attachments?: {
    readonly ids: readonly string[];
    /** `User.id` de l'expéditeur, ou son `Participant.id` s'il est invité. */
    readonly uploadedBy: readonly string[];
    readonly erase: (attachmentId: string) => Promise<void>;
  };
};

export type SettledMessage = {
  readonly conversationId: string;
  readonly messageId: string;
  /** La ligne porte déjà un chiffré de l'appareil : l'activation ne la concerne pas. */
  readonly sealedByDevice: boolean;
  /** Un RENVOI rend une ligne déjà écrite, peut-être d'avant l'activation : refusé, jamais effacé. */
  readonly replayed?: boolean;
  readonly traces?: WrittenTraces;
};

const REWRITTEN_TOKEN = /m\+([a-zA-Z0-9_-]{2,50})/gi;

export const linkTokensOf = (traces: Pick<WrittenTraces, 'processedContent' | 'trackingLinks'>): readonly string[] => [
  ...new Set([
    ...[...traces.processedContent.matchAll(REWRITTEN_TOKEN)].map((match) => match[1]),
    ...(traces.trackingLinks ?? []).map((link) => link.token),
  ]),
];

async function quietly(step: string, messageId: string, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    logger.error('trace of a refused message not erased', error as Error, { step, messageId });
    return false;
  }
}

async function eraseTraces(prisma: SettlementPrisma, message: SettledMessage, traces: WrittenTraces): Promise<void> {
  const tokens = linkTokensOf(traces);
  if (tokens.length > 0) {
    // Un lien est PARTAGÉ par adresse : seuls partent ceux que CET envoi vient de créer.
    await quietly('trackingLink', message.messageId, () => prisma.trackingLink.deleteMany({
      where: { token: { in: [...tokens] }, conversationId: message.conversationId, createdAt: { gte: traces.since }, ...unsetOrNull('messageId') },
    }));
  }
  const attachments = traces.attachments;
  if (!attachments || attachments.ids.length === 0) return;
  await quietly('attachment', message.messageId, async () => {
    // Les fichiers de l'expéditeur, que nul message ne porte : jamais ceux qu'un client nommerait chez autrui.
    const free = await prisma.messageAttachment.findMany({
      where: { id: { in: [...attachments.ids] }, uploadedBy: { in: [...attachments.uploadedBy] }, ...unsetOrNull('messageId') },
      select: { id: true },
    });
    for (const { id } of free) await quietly('attachment', message.messageId, () => attachments.erase(id));
  });
}

/** Efface la ligne, ce qui pend à elle, et ce que l'envoi a rangé à côté. Ne rejette jamais. */
async function eraseWrittenMessage(prisma: SettlementPrisma, message: SettledMessage): Promise<void> {
  await deleteMessageScopedRows(prisma, {
    messageId: message.messageId,
    onError: (model, error) => logger.error('row of a refused message not erased', error as Error, { model, messageId: message.messageId }),
  });
  const deleted = await quietly('message', message.messageId, () => prisma.message.delete({ where: { id: message.messageId } }));
  if (!deleted) {
    await quietly('message-content', message.messageId, () => prisma.message.updateMany({
      where: { id: message.messageId },
      data: { content: '', encryptedContent: null, encryptionMetadata: null, metadata: null, deletedAt: new Date() },
    }));
  }
  if (message.traces) await eraseTraces(prisma, message, message.traces);
}

/**
 * Tranche une ligne qui vient d'être écrite. `'end-to-end'` : elle est effacée
 * et l'envoi doit être REFUSÉ (`E2EE_PLAINTEXT_REFUSED`). `'obsoleted'` : elle
 * est née effacée (#14643). Dans les deux cas, rien ne part.
 */
export async function settleWrittenMessage(prisma: SettlementPrisma, message: SettledMessage): Promise<WrittenMessageSettlement> {
  const state = await readWrittenState(prisma, message.conversationId);
  if (state === 'unreadable') {
    if (message.sealedByDevice) return 'stands';
    if (!message.replayed) await eraseWrittenMessage(prisma, message);
    throw new WrittenRegimeUnreadableError();
  }
  if (!message.sealedByDevice && isEndToEndMode(state?.encryptionMode)) {
    if (!message.replayed) await eraseWrittenMessage(prisma, message);
    logger.info('plaintext refused: conversation became end-to-end while writing', { conversationId: message.conversationId, messageId: message.messageId });
    return 'end-to-end';
  }
  if (!state?.deletedAt) return 'stands';
  await quietly('obsolescence', message.messageId, () => prisma.message.updateMany({
    where: { id: message.messageId, ...unsetOrNull('deletedAt') },
    data: { deletedAt: state.deletedAt },
  }));
  return 'obsoleted';
}

/**
 * Pour une écriture DANS une ligne ou à côté d'elle (édition, sondage) : le
 * refus à lever une fois l'écriture défaite, ou `null` si elle tient.
 */
export async function refusalAfterWrite(prisma: RegimePrisma, conversationId: string): Promise<Error | null> {
  const state = await readWrittenState(prisma, conversationId);
  if (state === 'unreadable') return new WrittenRegimeUnreadableError();
  return isEndToEndMode(state?.encryptionMode) ? new E2eePlaintextRefusedError() : null;
}

/** Les colonnes qu'une édition remplace, telles qu'elles étaient ; ce que l'appelant n'a pas lu se VIDE. */
export type RowBeforeEdit = {
  readonly content: string | null;
  readonly isEncrypted?: boolean | null;
  readonly encryptionMode?: string | null;
  readonly encryptedContent?: string | null;
  readonly encryptionMetadata?: unknown;
  readonly originalLanguage?: string;
  readonly isEdited?: boolean | null;
  readonly editedAt?: Date | null;
  readonly thirdPartyEditorId?: string | null;
  readonly thirdPartyEditorRole?: string | null;
  readonly translations?: unknown;
  readonly metadata?: unknown;
};

const json = (value: unknown): Prisma.InputJsonValue | null => (value ?? null) as Prisma.InputJsonValue | null;

/**
 * Une édition admise avant l'activation et écrite après elle : le texte d'AVANT
 * revient, et le refus se lève — avant les compteurs, les mentions, la
 * diffusion et la retraduction. Le retour ne touche que NOTRE écriture
 * (`editedAt`) ; s'il échoue, le texte neuf est retiré plutôt que gardé.
 */
export async function assertEditStoodOutsideEndToEnd(
  prisma: RegimePrisma & { readonly message: Pick<PrismaClient['message'], 'updateMany'> },
  edit: { readonly messageId: string; readonly conversationId: string; readonly editedAt: Date; readonly before: RowBeforeEdit },
): Promise<void> {
  const refusal = await refusalAfterWrite(prisma, edit.conversationId);
  if (refusal === null) return;
  const { before } = edit;
  const where = { id: edit.messageId, editedAt: edit.editedAt };
  const restored = await quietly('edit', edit.messageId, () => prisma.message.updateMany({
    where,
    data: {
      content: before.content ?? '',
      isEncrypted: before.isEncrypted ?? false,
      encryptionMode: before.encryptionMode ?? null,
      encryptedContent: before.encryptedContent ?? null,
      encryptionMetadata: json(before.encryptionMetadata),
      ...(before.originalLanguage === undefined ? {} : { originalLanguage: before.originalLanguage }),
      isEdited: before.isEdited ?? false,
      editedAt: before.editedAt ?? null,
      thirdPartyEditorId: before.thirdPartyEditorId ?? null,
      thirdPartyEditorRole: before.thirdPartyEditorRole ?? null,
      translations: json(before.translations),
      metadata: json(before.metadata),
    },
  }));
  if (!restored) {
    await quietly('edit-content', edit.messageId, () => prisma.message.updateMany({ where: { id: edit.messageId }, data: { content: '' } }));
  }
  throw refusal;
}
