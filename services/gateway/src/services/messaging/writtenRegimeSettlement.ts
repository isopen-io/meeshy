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
 * Fail-closed : une relecture qui échoue trois fois ne prouve rien. La ligne est
 * effacée et l'envoi rendu REJOUABLE (`WrittenRegimeUnreadableError`). Les
 * fichiers téléversés restent, eux : le rejeu les nomme, et la conversation est
 * peut-être en clair. Ils ne partent que lorsque le bout en bout est PROUVÉ ;
 * abandonnés, le ménage des pièces orphelines les emporte.
 *
 * Une ligne que même l'effacement n'atteint pas est RETENUE
 * (`unsettledWrites.ts`) : son rejeu n'est jamais acquitté comme un doublon.
 *
 * La même lecture porte `deletedAt` (#14643) : l'envoi ne paie aucune requête
 * de plus que la relecture d'obsolescence qu'il faisait déjà.
 */
import type { Message, Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { unsetOrNull } from '../../utils/prisma-unset';
import { rearmPurgeForLateMessage, type LateMessagePrisma } from '../conversations/immediatePurge';
import { deleteMessageScopedRows, type MessageScopedPrisma } from './messageScopedRows';
import { E2eePlaintextRefusedError, isEndToEndMode, messageRowSealedFromServer } from './e2eePlaintextAdmission';
import { eraseSharedTranslations, type SharedTranslationErasureClient } from './sharedTranslationErasure';
import { holdUnsettledWrite, wasUnsettledWrite } from './unsettledWrites';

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

export type SettlementPrisma = MessageScopedPrisma & SharedTranslationErasureClient & RegimePrisma & LateMessagePrisma & {
  readonly message: Pick<PrismaClient['message'], 'delete' | 'updateMany'>;
  readonly trackingLink: Pick<PrismaClient['trackingLink'], 'deleteMany'>;
  readonly messageAttachment: Pick<PrismaClient['messageAttachment'], 'findMany'>;
};

type WrittenState = { readonly encryptionMode?: string | null; readonly deletedAt?: Date | null } | null;

/** Les attentes entre deux relectures : assez pour une coupure brève, sans retenir l'accusé d'envoi. */
const REREAD_DELAYS_MS = [50, 250] as const;

const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** La conversation telle qu'elle est APRÈS l'écriture ; trois lectures au plus, puis `'unreadable'`. */
async function readWrittenState(prisma: RegimePrisma, conversationId: string): Promise<WrittenState | 'unreadable'> {
  const read = async () => prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { deletedAt: true, encryptionMode: true },
  });
  try {
    return await REREAD_DELAYS_MS.reduce<Promise<WrittenState>>(
      (previous, delay) => previous.catch(() => pause(delay).then(read)),
      read(),
    );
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

type ErasedMessage = Pick<SettledMessage, 'conversationId' | 'messageId' | 'traces'>;

/** Les fichiers déjà téléversés : effacés sur une activation PROUVÉE, gardés pour le rejeu sinon. */
type UploadedFiles = 'erased' | 'kept';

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

async function eraseTraces(prisma: SettlementPrisma, message: ErasedMessage, traces: WrittenTraces, files: UploadedFiles): Promise<void> {
  const tokens = linkTokensOf(traces);
  if (tokens.length > 0) {
    // Un lien est PARTAGÉ par adresse : seuls partent ceux que CET envoi vient de créer.
    await quietly('trackingLink', message.messageId, () => prisma.trackingLink.deleteMany({
      where: { token: { in: [...tokens] }, conversationId: message.conversationId, createdAt: { gte: traces.since }, ...unsetOrNull('messageId') },
    }));
  }
  const attachments = traces.attachments;
  if (files === 'kept' || !attachments || attachments.ids.length === 0) return;
  await quietly('attachment', message.messageId, async () => {
    // Les fichiers de l'expéditeur, que nul message ne porte : jamais ceux qu'un client nommerait chez autrui.
    const free = await prisma.messageAttachment.findMany({
      where: { id: { in: [...attachments.ids] }, uploadedBy: { in: [...attachments.uploadedBy] }, ...unsetOrNull('messageId') },
      select: { id: true },
    });
    for (const { id } of free) await quietly('attachment', message.messageId, () => attachments.erase(id));
  });
}

/** Prisma P2025 : la ligne n'est plus là, ce que l'effacement voulait. */
const alreadyGone = (error: unknown): void => {
  if ((error as { code?: unknown } | null)?.code !== 'P2025') throw error;
};

/**
 * Efface la ligne, ce qui pend à elle, et ce que l'envoi a rangé à côté.
 * `false` : le clair est encore en base. À défaut de suppression, la ligne se
 * vide et REND sa clé d'idempotence, sans quoi le rejeu la prendrait pour lui.
 */
async function tryEraseWrittenMessage(prisma: SettlementPrisma, message: ErasedMessage, files: UploadedFiles): Promise<boolean> {
  await deleteMessageScopedRows(prisma, {
    messageId: message.messageId,
    onError: (model, error) => logger.error('row of a refused message not erased', error as Error, { model, messageId: message.messageId }),
  });
  await quietly('sharedTranslation', message.messageId, () => eraseSharedTranslations(prisma, { messageIds: [message.messageId] }));
  const erased = await quietly('message', message.messageId, () => prisma.message.delete({ where: { id: message.messageId } }).catch(alreadyGone))
    || await quietly('message-content', message.messageId, () => prisma.message.updateMany({
      where: { id: message.messageId },
      data: { content: '', encryptedContent: null, encryptionMetadata: null, metadata: null, translations: null, clientMessageId: null, deletedAt: new Date() },
    }));
  if (message.traces) await eraseTraces(prisma, message, message.traces, files);
  return erased;
}

/** Efface, ou RETIENT la ligne jusqu'à ce que l'effacement aboutisse. Ne rejette jamais. */
export async function eraseWrittenMessage(prisma: SettlementPrisma, message: ErasedMessage, files: UploadedFiles): Promise<void> {
  const erase = () => tryEraseWrittenMessage(prisma, message, files);
  if (!(await erase())) holdUnsettledWrite(message.messageId, erase);
}

/**
 * Tranche une ligne qui vient d'être écrite. `'end-to-end'` : elle est effacée
 * et l'envoi doit être REFUSÉ (`E2EE_PLAINTEXT_REFUSED`). `'obsoleted'` : elle
 * est née effacée (#14643). Dans les deux cas, rien ne part.
 */
export async function settleWrittenMessage(prisma: SettlementPrisma, message: SettledMessage): Promise<WrittenMessageSettlement> {
  if (message.replayed && await wasUnsettledWrite(message.messageId)) throw new WrittenRegimeUnreadableError();
  const state = await readWrittenState(prisma, message.conversationId);
  if (state === 'unreadable') {
    if (message.sealedByDevice) return 'stands';
    if (!message.replayed) await eraseWrittenMessage(prisma, message, 'kept');
    throw new WrittenRegimeUnreadableError();
  }
  if (!message.sealedByDevice && isEndToEndMode(state?.encryptionMode)) {
    if (!message.replayed) await eraseWrittenMessage(prisma, message, 'erased');
    logger.info('plaintext refused: conversation became end-to-end while writing', { conversationId: message.conversationId, messageId: message.messageId });
    return 'end-to-end';
  }
  if (!state?.deletedAt) return 'stands';
  await quietly('obsolescence', message.messageId, () => prisma.message.updateMany({
    where: { id: message.messageId, ...unsetOrNull('deletedAt') },
    data: { deletedAt: state.deletedAt },
  }));
  await quietly('late-purge', message.messageId, () => rearmPurgeForLateMessage(prisma, message.conversationId));
  return 'obsoleted';
}

/**
 * Le règlement de la ligne que `saveMessage` vient d'écrire : le refus est LEVÉ une
 * fois la ligne effacée, et un message né effacé (#14643) revient marqué.
 */
export async function settleSavedMessage<Row extends Message & { readonly sender?: { readonly userId?: string | null } | null }>(
  prisma: SettlementPrisma,
  row: Row,
  { sealedByDevice, replayed, written }: {
    readonly sealedByDevice: boolean;
    readonly replayed: boolean;
    readonly written: Pick<WrittenTraces, 'since' | 'processedContent' | 'trackingLinks'> & {
      readonly attachmentIds?: readonly string[];
      readonly eraseAttachment: (attachmentId: string) => Promise<void>;
    };
  },
): Promise<SavedMessage> {
  const { attachmentIds = [], eraseAttachment, ...traces } = written;
  const settlement = await settleWrittenMessage(prisma, {
    conversationId: row.conversationId, messageId: row.id, sealedByDevice, replayed,
    traces: { ...traces, attachments: { ids: attachmentIds, uploadedBy: uploaderIdsOf(row), erase: eraseAttachment } },
  });
  if (settlement === 'end-to-end') throw new E2eePlaintextRefusedError();
  return settlement === 'obsoleted' ? { ...row, conversationObsoleted: true } : row;
}

/**
 * Pour une écriture DANS une ligne (édition) : le refus à lever une fois
 * l'écriture défaite, ou `null` si elle tient.
 */
export async function refusalAfterWrite(prisma: RegimePrisma, conversationId: string): Promise<Error | null> {
  return refusalOf(await readWrittenState(prisma, conversationId));
}

const refusalOf = (state: WrittenState | 'unreadable'): Error | null => {
  if (state === 'unreadable') return new WrittenRegimeUnreadableError();
  return isEndToEndMode(state?.encryptionMode) ? new E2eePlaintextRefusedError() : null;
};

/** La conversation s'est effacée pendant l'écriture : ce qui vient de s'écrire part avec elle. */
export class ConversationErasedWhileWritingError extends Error {
  constructor() {
    super('conversation erased while writing');
    this.name = 'ConversationErasedWhileWritingError';
  }
}

/** Pour ce qui s'écrit À CÔTÉ d'un message (un sondage) : la purge a pu passer avant, et ne repassera pas pour lui. */
export async function refusalAfterSideWrite(prisma: RegimePrisma, conversationId: string): Promise<Error | null> {
  const state = await readWrittenState(prisma, conversationId);
  return refusalOf(state) ?? (state !== 'unreadable' && state?.deletedAt ? new ConversationErasedWhileWritingError() : null);
}

/** Au-delà, l'écrivain d'une ligne l'a réglée ou s'est arrêté : elle appartient à l'histoire d'avant l'activation. */
const SETTLEMENT_WINDOW_MS = 60_000;

export type ReplayedRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly createdAt: Date;
  readonly isEncrypted?: boolean | null;
  readonly encryptionMode?: string | null;
};

/**
 * Un renvoi retrouve une ligne déjà écrite, AVANT l'admission du régime. Une
 * ligne RÉCENTE peut être celle que son écrivain règle encore : le régime se
 * relit, et un bout en bout refuse le renvoi (elle va s'effacer) avant tout
 * accusé et toute retraduction. Une ligne ANCIENNE est partie depuis longtemps :
 * la refuser marquerait « échoué » un message reçu. Elle est acquittée, et
 * `'read-by-device'` dit que le serveur ne la retraduit plus.
 */
export async function settleReplayedRow(prisma: RegimePrisma, row: ReplayedRow): Promise<'stands' | 'read-by-device'> {
  if (await wasUnsettledWrite(row.id)) throw new WrittenRegimeUnreadableError();
  if (messageRowSealedFromServer({ isEncrypted: row.isEncrypted ?? false, encryptionMode: row.encryptionMode ?? null })) return 'stands';
  const refusal = await refusalAfterWrite(prisma, row.conversationId);
  if (refusal === null) return 'stands';
  if (Date.now() - row.createdAt.getTime() < SETTLEMENT_WINDOW_MS) throw refusal;
  return 'read-by-device';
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
