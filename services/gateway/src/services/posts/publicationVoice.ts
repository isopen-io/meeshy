import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isSealedStorageKey, processAtRestFileAccess } from '../attachments/atRest/atRestFiles';
import { storageKeyFromMediaUrl } from '../attachments/mediaStorageKey';

type VoicePrisma = Pick<PrismaClient, 'postMedia' | 'messageAttachment'>;

export type VoiceSource = {
  readonly audioUrl?: string | null;
  readonly audioDuration?: number | null;
  readonly media?: readonly { readonly fileUrl: string | null }[] | null;
};

export type PublicationVoice = { readonly audioUrl: string; readonly audioDuration?: number };

/** Le nom qu'écrit `MediaService` pour la copie d'un média de publication. */
const PUBLICATION_COPY = /^snapshots\/snapshot_[0-9a-f-]{36}(?:\.[a-z0-9]+)?$/i;

async function isSealed(key: string): Promise<boolean> {
  if (isSealedStorageKey(key)) return true;
  const access = processAtRestFileAccess();
  return access !== null && (await access.store.find(key)) !== null;
}

/** Une copie qu'aucune ligne ne réclame : celle d'un média ou d'un message appartient à sa ligne. */
async function isUnclaimedCopy(prisma: VoicePrisma, key: string): Promise<boolean> {
  if (!PUBLICATION_COPY.test(key)) return false;
  const where = { filePath: key };
  const [media, attachment] = await Promise.all([
    prisma.postMedia.findFirst({ where, select: { id: true } }),
    prisma.messageAttachment.findFirst({ where, select: { id: true } }),
  ]);
  return media === null && attachment === null;
}

/**
 * La voix d'une publication, reprise par sa republication : l'un de ses médias, ou sa copie de publication. `null` :
 * elle n'en a pas, et la republication part sans voix.
 */
export async function publicationVoice(prisma: VoicePrisma, source: VoiceSource): Promise<PublicationVoice | null> {
  const key = source.audioUrl ? storageKeyFromMediaUrl(source.audioUrl) : null;
  if (!source.audioUrl || key === null) return null;
  const own = (source.media ?? []).some(({ fileUrl }) => fileUrl !== null && storageKeyFromMediaUrl(fileUrl) === key);
  if (!own && !(await isUnclaimedCopy(prisma, key))) return null;
  if (await isSealed(key)) return null;
  return { audioUrl: source.audioUrl, ...(source.audioDuration == null ? {} : { audioDuration: source.audioDuration }) };
}
