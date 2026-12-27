/**
 * #13100 — une piste TTS reçue du translator s'écrit sous `translated/`, et
 * son adresse ne s'ANNONCE que si elle a bien été écrite : une écriture qui
 * échoue (disque, verrou de scellement) ne publie jamais, en base ni en temps
 * réel, une adresse vers un fichier absent. La traduction garde son texte.
 * Sans binaire, l'adresse attendue reste annoncée comme avant (le binaire suit
 * par un autre chemin) — sauf pour une traduction TEXTE SEULE (#16340) : sa
 * TTS a échoué, aucune piste ne suivra, rien n'est annoncé.
 */
import { promises as fs } from 'fs';
import path from 'path';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { writeTranslatedTrack } from '../attachments/atRest/translatedTrackWrite';
import type { AttachmentTranslations } from '@meeshy/shared/types/attachment-audio';

const logger = enhancedLogger.child({ module: 'translatedTrackSave' });

export const TRANSLATED_TRACK_NOT_WRITTEN = 'TRANSLATED_TRACK_NOT_WRITTEN';

export type TrackLocation = { readonly path?: string; readonly url?: string };

type TrackedEntry = TrackLocation & {
  readonly deletedAt?: Date | string | null;
  readonly cloned?: boolean;
  readonly quality?: number;
  readonly voiceModelId?: string;
};

/**
 * Fusionne les traductions entrantes dans celles qui sont inscrites. Une
 * entrée dont la piste n'a pas pu s'écrire (ni `path` ni `url`) GARDE la
 * référence de la piste précédente de sa langue : son fichier reste sur le
 * disque, et c'est cette référence qui le fera effacer avec la pièce (vue
 * unique, éphémère, suppression). Sans elle, il deviendrait orphelin.
 *
 * La piste gardée reste CE QU'ELLE EST (#26323) : une voix clonée ne devient pas
 * générique parce que sa nouvelle synthèse a échoué, sinon elle se resservirait
 * après le retrait de l'accord.
 */
export function mergeTranslationEntries<T extends TrackedEntry = AttachmentTranslations[string]>(
  existing: Readonly<Record<string, T>>,
  incoming: Readonly<Record<string, NoInfer<T>>>
): Record<string, T> {
  const kept = Object.fromEntries(
    Object.entries(incoming).map(([language, entry]) => {
      const previous = existing[language];
      const lostTrack = entry.path === undefined && entry.url === undefined && previous !== undefined && !previous.deletedAt && (previous.path !== undefined || previous.url !== undefined);
      return [language, lostTrack ? { ...entry, path: previous.path, url: previous.url, cloned: previous.cloned, quality: previous.quality, voiceModelId: previous.voiceModelId } : entry];
    })
  );
  return { ...existing, ...kept };
}

export async function saveTranslatedTrack(
  prisma: Pick<PrismaClient, 'messageAttachment' | 'message'>,
  track: {
    readonly translatedDir: string;
    readonly filename: string;
    readonly attachmentId: string;
    readonly language: string;
    readonly binary?: Buffer | null;
    readonly base64?: string | null;
    readonly textOnly?: boolean;
  }
): Promise<TrackLocation> {
  if (track.textOnly) return {};
  const localPath = path.resolve(track.translatedDir, track.filename);
  const location = { path: localPath, url: `/api/v1/attachments/file/translated/${track.filename}` };
  if (!track.binary && !track.base64) {
    logger.warn(`   ⚠️ Aucun binaire disponible pour ${track.attachmentId} (${track.language})`);
    return location;
  }
  try {
    await fs.mkdir(track.translatedDir, { recursive: true });
    const bytes = track.binary || Buffer.from(track.base64 as string, 'base64');
    await writeTranslatedTrack(prisma, { absolutePath: localPath, bytes, attachmentId: track.attachmentId, language: track.language });
    logger.info(`   📁 Audio sauvegardé (${track.binary ? 'multipart' : 'base64'}): ${track.attachmentId} (${track.language}, ${(bytes.length / 1024).toFixed(1)}KB)`);
    return location;
  } catch (error) {
    // Une ligne COMPTABLE par piste perdue (le rejeu automatique est à venir).
    logger.error('piste traduite non écrite : non annoncée, la précédente garde sa référence', undefined, {
      code: TRANSLATED_TRACK_NOT_WRITTEN,
      language: track.language,
      reason: error instanceof Error ? error.name : 'unknown',
    });
    return {};
  }
}
