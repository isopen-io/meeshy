import type { FastifyRequest } from 'fastify';
import { AUDIO_BASE64_SIZE_THRESHOLD } from '../../services/zmq-translation/types';
import { logger } from '../../utils/logger';
import { discardFilePart, isFileSizeOverflow, isTooManyFiles, readPartWithin } from '../attachments/uploadDestination';

export type TranscribeInput = {
  audioBase64?: string;
  audioFormat?: string;
  attachmentId?: string;
  language?: string;
};

const FORM_FIELDS = ['language', 'attachmentId', 'audioFormat'] as const;
const isFormField = (name: string): name is (typeof FORM_FIELDS)[number] => FORM_FIELDS.some((field) => field === name);

const formatOf = (filename: string, mimetype: string | undefined): string =>
  filename.split('.').pop()?.toLowerCase() || mimetype?.split('/').pop() || 'wav';

/**
 * Le formulaire de `POST /voice/transcribe`, ou `null` quand le fichier dépasse ce qu'on sait transcrire. Le corps est
 * toujours lu jusqu'au bout, l'excédent jeté au fil de l'eau : répondre avant la fin laisserait bloqué un client qui
 * écrit tout avant de lire.
 */
export async function readTranscribeUpload(request: FastifyRequest): Promise<TranscribeInput | null> {
  const input: TranscribeInput = {};
  let tooLarge = false;
  try {
    for await (const part of request.parts()) {
      if (part.type === 'field') {
        if (isFormField(part.fieldname)) input[part.fieldname] = part.value as string;
        continue;
      }
      if (part.fieldname !== 'file' || tooLarge) {
        await discardFilePart(part.file);
        continue;
      }
      const audio = await readPartWithin(part.file, AUDIO_BASE64_SIZE_THRESHOLD);
      if (audio === null) {
        tooLarge = true;
        continue;
      }
      input.audioBase64 = audio.toString('base64');
      input.audioFormat = formatOf(part.filename || '', part.mimetype);
      logger.info(`[VoiceRoutes] Transcribe file upload: format=${input.audioFormat}, size=${(audio.length / 1024).toFixed(1)}KB`);
    }
  } catch (error) {
    if (isFileSizeOverflow(error) || isTooManyFiles(error)) return null;
    throw error;
  }
  return tooLarge ? null : input;
}
