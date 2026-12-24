/**
 * LE FICHIER D'UN FOND, tel que la passerelle le MESURE (#26356). Le type vient des
 * octets, la durée et le son de ffprobe : ni le type annoncé, ni la durée de la ligne
 * — un client peut l'avoir écrite — ne comptent. Qui a le droit de choisir ce fichier
 * se juge avant, dans `backgroundMediaGuard.ts`.
 *
 * Les octets se lisent où qu'ils soient : disque, seau, scellé au repos. ffprobe veut un
 * chemin ; un fichier qui n'est pas en clair sur le disque est donc recopié le temps de
 * la mesure dans le dossier des temporaires du scellement, puis effacé.
 */
import { createWriteStream, promises as fs } from 'fs';
import path from 'path';
import type { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import {
  BACKGROUND_MEDIA_LIMITS,
  refuseBackgroundMedia,
  type BackgroundMediaRefusal,
  type MediaConversationBackground,
} from '@meeshy/shared/types/conversation-appearance';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { atRestSealingOf, diskBytes, isBucketUnavailable, locateCurrentStoredBytes, type StoredBytes, type StoredBytesSource } from '../../routes/attachments/storedBytes';
import { atRestTemporaryPath } from '../attachments/atRest/atRestFiles';
import { mediaMimeTypeOf, RECOMMENDED_SIGNATURE_PREFIX_BYTES } from '../attachments/ContentSignature';
import { confinedMediaPath } from '../attachments/mediaFileConfinement';
import { MetadataManager } from '../attachments/MetadataManager';
import { stripVideoMetadataFile } from '../attachments/VideoMetadataStrip';

const logger = enhancedLogger.child({ module: 'BackgroundMedia' });

export type BackgroundMediaKind = MediaConversationBackground['kind'];

export type BackgroundMedia = {
  readonly mimeType: string;
  readonly bytes: number;
  /** `null` pour une image, et pour une vidéo dont rien ne dit la durée. */
  readonly durationMs: number | null;
  readonly hasSound: boolean;
};

export type BackgroundMediaInspection =
  | { readonly kind: 'admitted'; readonly media: BackgroundMedia }
  | { readonly kind: 'refused'; readonly reason: BackgroundMediaRefusal }
  /** Ses octets ne se lisent pas : absent, illisible, ou seau injoignable. */
  | { readonly kind: 'missing' };

const MISSING: BackgroundMediaInspection = { kind: 'missing' };
const refused = (reason: BackgroundMediaRefusal): BackgroundMediaInspection => ({ kind: 'refused', reason });

const FAMILY: Readonly<Record<BackgroundMediaKind, string>> = { photo: 'image/', video: 'video/' };

type LocatedFile = {
  readonly source: StoredBytesSource & { readonly uploadRoot: string };
  readonly filePath: string;
  readonly stored: StoredBytes;
  /** En clair, là où la ligne le dit : ffprobe le lit et ffmpeg peut le réécrire. */
  readonly plainOnDisk: boolean;
};

/** Le dossier où les pièces jointes se DÉPOSENT (`UploadProcessor`, `tus-handler`). */
const depositRoot = (source: StoredBytesSource): string => path.resolve(source.uploadRoot ?? (process.env.UPLOAD_PATH || '/app/uploads'));

async function locate(storageKey: string, given: StoredBytesSource): Promise<LocatedFile | null> {
  const source = { ...given, uploadRoot: depositRoot(given) };
  const filePath = await confinedMediaPath(source.uploadRoot, storageKey);
  if (filePath === null) return null;
  const stored = await locateCurrentStoredBytes(filePath, source);
  if (stored === null || isBucketUnavailable(stored)) return null;
  const plainOnDisk = (await diskBytes(filePath)) !== null && (await atRestSealingOf(filePath, source)).kind === 'plain';
  return { source, filePath, stored, plainOnDisk };
}

async function bufferOf(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

async function headOf({ size, open }: StoredBytes): Promise<Buffer | null> {
  if (size === 0) return Buffer.alloc(0);
  const stream = await open({ start: 0, end: Math.min(RECOMMENDED_SIGNATURE_PREFIX_BYTES, size) - 1 });
  return stream === null ? null : bufferOf(stream);
}

/** Lit `file` par un chemin : le sien, ou celui d'une copie claire qui ne survit pas à la lecture. */
async function withFilePath<T>(file: LocatedFile, read: (filePath: string) => Promise<T>): Promise<T | null> {
  if (file.plainOnDisk) return read(file.filePath);
  const copy = atRestTemporaryPath(file.source.uploadRoot, 'unsealing');
  try {
    await fs.mkdir(path.dirname(copy), { recursive: true, mode: 0o700 });
    const bytes = await file.stored.open();
    if (bytes === null) return null;
    await pipeline(bytes, createWriteStream(copy, { mode: 0o600, flags: 'wx' }));
    return await read(copy);
  } finally {
    await fs.rm(copy, { force: true }).catch(() => undefined);
  }
}

async function probeVideo(uploadRoot: string, filePath: string): Promise<Pick<BackgroundMedia, 'durationMs' | 'hasSound'> | null> {
  const probe = new MetadataManager(uploadRoot);
  const [streams, metadata] = await Promise.all([
    probe.probeMediaStreams(filePath),
    probe.extractVideoMetadata(path.relative(uploadRoot, filePath)).catch(() => null),
  ]);
  return streams === null || metadata === null ? null : { durationMs: metadata.duration > 0 ? metadata.duration : null, hasSound: streams.audio };
}

async function inspect(file: LocatedFile, kind: BackgroundMediaKind): Promise<BackgroundMediaInspection> {
  const head = await headOf(file.stored);
  if (head === null) return MISSING;
  const mimeType = mediaMimeTypeOf(head);
  const bytes = file.stored.size;
  if (mimeType === null || !mimeType.startsWith(FAMILY[kind])) return refused('unsupported');
  if (kind === 'video' && !file.plainOnDisk && bytes > BACKGROUND_MEDIA_LIMITS.videoMaxBytes) return refused('video-too-large');
  const measured = kind === 'photo' ? { durationMs: null, hasSound: false } : await withFilePath(file, (filePath) => probeVideo(file.source.uploadRoot, filePath));
  if (measured === null) return refused('unsupported');
  const refusal = refuseBackgroundMedia({ mimeType, bytes, durationMs: measured.durationMs });
  return refusal === null ? { kind: 'admitted', media: { mimeType, bytes, ...measured } } : refused(refusal);
}

/** Mesure le fichier `storageKey` et le juge par la loi partagée des fonds. */
export async function inspectBackgroundMedia(storageKey: string, kind: BackgroundMediaKind, source: StoredBytesSource = {}): Promise<BackgroundMediaInspection> {
  try {
    const file = await locate(storageKey, source);
    return file === null ? MISSING : await inspect(file, kind);
  } catch (error) {
    logger.warn('a background file could not be read', { error: error instanceof Error ? error.message : String(error) });
    return MISSING;
  }
}

/**
 * Retire le son d'une vidéo, sans toucher à son image, et rend ce qu'elle est APRÈS.
 * `null` : rien n'a été retiré — le fichier n'est pas en clair sur le disque, ou
 * ffmpeg a échoué —, et le fichier est resté tel quel.
 */
export async function silenceBackgroundVideo(storageKey: string, mimeType: string, source: StoredBytesSource = {}): Promise<BackgroundMedia | null> {
  try {
    const file = await locate(storageKey, source);
    if (file === null || !file.plainOnDisk) return null;
    if (!(await stripVideoMetadataFile({ filePath: file.filePath, mimeType, silent: true }))) return null;
  } catch (error) {
    logger.warn('the sound of a background video could not be removed', { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
  const after = await inspectBackgroundMedia(storageKey, 'video', source);
  return after.kind === 'admitted' && !after.media.hasSound ? after.media : null;
}
