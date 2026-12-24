import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { MESSAGE_PROTECTION_SELECT } from '@meeshy/shared/utils/message-protection';
import {
  atRestSealingOf,
  diskBytes,
  isBucketUnavailable,
  locateCurrentStoredBytes,
} from '../../routes/attachments/storedBytes';
import { MESSAGE_ATTACHMENT_ORDER } from '../attachments/attachmentOrder';
import { resolveInsideUploadRoot } from '../attachments/derivedAttachmentFiles';
import { sharedPlaceFromMetadata } from '../location/sharedPlace';
import { promisesDestruction } from '../MessageLifetimeSweepService';
import { translationSourceOf } from '../messaging/atRestTranslationSource';
import { messageRowSealedFromServer } from '../messaging/e2eePlaintextAdmission';
import { SHORT_LINK_PATTERN, tokensInContent } from '../messaging/messageRemovalEffects';
import { AT_REST_MESSAGE_SELECT, type AtRestKeyring } from '../messaging/serverAtRest';
import { stickerFromMetadata } from '../stickers/messageSticker';
import type { CopyBody, FileToKeep } from './messageVault';

/**
 * CE QU'UNE COPIE PREND D'UN MESSAGE (#26336), lu une seule fois et en clair.
 *
 * Trois réponses, et la troisième n'est pas la deuxième : une copie, rien à
 * garder, ou « pas maintenant ». Un message que rien n'ouvre à cet instant — clé
 * absente, seau muet — LÈVE : le ranger vide détruirait la preuve en ayant l'air
 * de l'avoir gardée.
 */

/** Au-delà, un fichier n'est pas recopié : la copie dit qu'il manque. */
export const MAX_KEPT_FILE_BYTES = 500 * 1024 * 1024;

export const SNAPSHOT_SELECT = {
  id: true,
  senderId: true,
  createdAt: true,
  content: true,
  originalLanguage: true,
  messageType: true,
  messageSource: true,
  metadata: true,
  ...MESSAGE_PROTECTION_SELECT,
  ...AT_REST_MESSAGE_SELECT,
  attachments: {
    select: {
      id: true, originalName: true, caption: true, mimeType: true, fileSize: true, filePath: true, isEncrypted: true, isViewOnce: true,
    },
    orderBy: MESSAGE_ATTACHMENT_ORDER,
  },
} as const satisfies Prisma.MessageSelect;

export type SnapshotRow = Prisma.MessageGetPayload<{ select: typeof SNAPSHOT_SELECT }>;
type SnapshotFile = SnapshotRow['attachments'][number];

export class MessageNotReadableNowError extends Error {
  constructor(reason: string) {
    super(`message cannot be read now: ${reason}`);
    this.name = 'MessageNotReadableNowError';
  }
}

export type SnapshotReader = {
  readonly prisma: Pick<PrismaClient, 'poll' | 'trackingLink'>;
  readonly keyring: AtRestKeyring;
  readonly uploadRoot: string;
  readonly maxFileBytes?: number;
};
export type MessageSnapshot = { readonly body: Omit<CopyBody, 'senderName'>; readonly files: readonly FileToKeep[] };

/** Un règlement interrompu par un fichier qui résiste laisse une ligne vidée, dont les pièces n'ont plus de nom. */
const alreadyEmptied = ({ content, attachments }: SnapshotRow): boolean =>
  content === '' && attachments.length > 0 && attachments.every(({ originalName }) => originalName === '');

const keepsNothing = (row: SnapshotRow): boolean =>
  row.messageType === 'system' ||
  row.messageSource === 'system' ||
  promisesDestruction(row) ||
  messageRowSealedFromServer(row) ||
  alreadyEmptied(row);

async function fileOf(file: SnapshotFile, { uploadRoot, maxFileBytes = MAX_KEPT_FILE_BYTES }: SnapshotReader): Promise<FileToKeep> {
  const described = { name: file.originalName || null, caption: file.caption ?? null, mimeType: file.mimeType, size: file.fileSize };
  const target = file.isEncrypted ? null : resolveInsideUploadRoot(uploadRoot, file.filePath);
  if (target === null) return { ...described, bytes: null };

  const located = await locateCurrentStoredBytes(target, { uploadRoot });
  if (isBucketUnavailable(located)) throw new MessageNotReadableNowError('media bucket unavailable');
  if (located === null) {
    const closed = (await atRestSealingOf(target, { uploadRoot })).kind === 'sealed' && (await diskBytes(target)) !== null;
    if (closed) throw new MessageNotReadableNowError('file sealed at rest without its key');
    return { ...described, bytes: null };
  }
  return {
    ...described,
    size: located.size,
    bytes: located.size > maxFileBytes ? null : { size: located.size, open: () => located.open() },
  };
}

/** Une adresse suivie ne garde dans le texte qu'un code court : la copie la rend telle qu'elle a été écrite. */
async function withItsAddresses(prisma: SnapshotReader['prisma'], content: string): Promise<string> {
  const tokens = [...new Set(tokensInContent(content))];
  if (tokens.length === 0) return content;
  const links = await prisma.trackingLink.findMany({ where: { token: { in: tokens } }, select: { token: true, originalUrl: true }, take: tokens.length });
  const written = new Map(links.map(({ token, originalUrl }) => [token, `<${originalUrl}>`]));
  return content.replace(SHORT_LINK_PATTERN, (code: string, token: string) => written.get(token) ?? code);
}

async function pollOf(prisma: SnapshotReader['prisma'], { id, messageType }: SnapshotRow): Promise<CopyBody['poll']> {
  if (messageType !== 'poll') return null;
  const poll = await prisma.poll.findUnique({ where: { messageId: id }, select: { question: true, options: true } });
  return poll && { question: poll.question, options: poll.options.map(({ text }) => text) };
}

/** Ce que ce message laisserait dans une copie ; `null` quand il n'en laisse aucune. */
export async function snapshotOf(row: SnapshotRow, reader: SnapshotReader): Promise<MessageSnapshot | null> {
  if (keepsNothing(row)) return null;
  const source = await translationSourceOf(row, reader.keyring);
  if (!source.readable) throw new MessageNotReadableNowError('text sealed at rest without its key');

  const body = {
    content: await withItsAddresses(reader.prisma, source.row.content ?? ''),
    language: row.originalLanguage,
    messageType: row.messageType,
    messageSource: row.messageSource,
    place: sharedPlaceFromMetadata(row.metadata),
    sticker: stickerFromMetadata(row.metadata),
    poll: await pollOf(reader.prisma, row),
  };
  if (body.content.trim() === '' && row.attachments.length === 0 && !body.place && !body.sticker && !body.poll) return null;
  const files: FileToKeep[] = [];
  for (const attachment of row.attachments) files.push(await fileOf(attachment, reader));
  return { body, files };
}
