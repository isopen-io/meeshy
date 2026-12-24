/**
 * LA FICHE DU FICHIER D'UN FOND (#26356) — ce que `GET /attachments/:id/metadata` rend
 * d'une pièce qu'aucun message ne porte, au lecteur que sa loi admet
 * (`backgroundFileReading.ts`) : de quoi la PEINDRE, et rien d'autre. Ni nom de fichier, ni
 * expéditeur, ni transcription, ni rendu dérivé.
 *
 * L'adresse nue du fichier est refusée (`readerFileGate.ts`). Ses adresses partent donc
 * signées pour ce lecteur ; sans clé de signature, ou sans participation à nommer, elles
 * sont celles que sa session ouvre, par identifiant.
 */
import { createHash } from 'crypto';
import type { FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { apiPath } from '@meeshy/shared/api/prefix';
import { BACKGROUND_FILE_SELECT, backgroundReaderOf, readingOfBackgroundFile, type BackgroundFilePrisma } from './backgroundFileReading';
import { storageKeyFromMediaUrl } from './mediaStorageKey';
import type { ReaderFileUrlSigner } from './readerFileSignature';
import { isSignableStorageKey } from './signedAttachmentUrls';

const DETAIL_SELECT = {
  ...BACKGROUND_FILE_SELECT,
  mimeType: true, fileSize: true, fileUrl: true, thumbnailUrl: true, thumbHash: true,
  width: true, height: true, duration: true, isEncrypted: true, createdAt: true,
} as const;

export type BackgroundFileDetailRequest = {
  readonly attachmentId: string;
  readonly request: FastifyRequest;
  readonly signer: ReaderFileUrlSigner | null;
  readonly now: Date;
};

/** `null` : ce n'est pas le fichier d'un fond, ou ce lecteur ne le lit pas. */
export async function backgroundFileDetail(
  prisma: BackgroundFilePrisma & Pick<PrismaClient, 'messageAttachment'>,
  { attachmentId, request, signer, now }: BackgroundFileDetailRequest,
) {
  const reader = backgroundReaderOf(request);
  const file = reader && (await prisma.messageAttachment.findUnique({ where: { id: attachmentId }, select: DETAIL_SELECT }));
  const reading = file && (await readingOfBackgroundFile(prisma, { file, reader, now }));
  if (!file || !reading) return null;

  const { participantId } = reading;
  const addressOf = (stored: string, bySession: string): string => {
    const storageKey = storageKeyFromMediaUrl(stored);
    return signer && participantId && storageKey !== null && isSignableStorageKey(storageKey)
      ? signer.sign({ storageKey, attachmentId: file.id, readerParticipantId: participantId })
      : bySession;
  };
  const bySession = apiPath(`/attachments/${file.id}`);
  const attachment = {
    id: file.id,
    mimeType: file.mimeType,
    fileSize: file.fileSize,
    fileUrl: addressOf(file.fileUrl, bySession),
    thumbnailUrl: file.thumbnailUrl ? addressOf(file.thumbnailUrl, `${bySession}/thumbnail`) : null,
    thumbHash: file.thumbHash,
    width: file.width,
    height: file.height,
    duration: file.duration,
    isEncrypted: file.isEncrypted,
    createdAt: file.createdAt,
  };
  // L'étiquette suit TOUT ce qui est servi : une adresse échue, une miniature arrivée après coup.
  return { attachment, etag: `"${file.id}-${createHash('sha256').update(JSON.stringify(attachment)).digest('base64url').slice(0, 16)}"` };
}
