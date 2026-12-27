import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { loadAudioAsBinary } from '../zmq-translation/utils/zmq-helpers';
import { serverReadsAttachmentCarrier } from './attachmentCarrierServerReadable';
import { confinedMediaPath } from './mediaFileConfinement';

/**
 * L'audio d'une pièce en base64, tel que le traducteur le reçoit : il ne monte pas le dossier des médias, un chemin ne
 * lui dirait rien. `null` : pas d'audio que la passerelle lise ou envoie.
 */
export async function attachmentAudio(
  prisma: Pick<PrismaClient, 'message'>,
  attachment: { readonly filePath: string | null; readonly mimeType: string | null; readonly messageId: string | null }
): Promise<string | null> {
  if (!attachment.filePath || !attachment.mimeType?.startsWith('audio/')) return null;
  if (!(await serverReadsAttachmentCarrier(prisma, attachment.messageId))) return null;
  const audioPath = await confinedMediaPath(process.env.UPLOAD_PATH || '/app/uploads', attachment.filePath);
  const audio = audioPath ? await loadAudioAsBinary(audioPath) : null;
  return audio ? audio.buffer.toString('base64') : null;
}
