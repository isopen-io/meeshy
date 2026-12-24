import { randomBytes } from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { ciphertextSizeFor, DEFAULT_CIPHERTEXT_SEGMENT_SIZE, openSealedRange, sealSegments } from '../attachments/atRest/sealedFileFormat';

/**
 * LES FICHIERS D'UNE COPIE GARDÉE (#26336) : un dossier par copie, sous
 * `<dépôts>/.evidence`. Un nom qui commence par un point n'est servi par aucune
 * route de fichiers et ne part pas vers le seau (`isSafeStorageKey`).
 *
 * Chaque fichier a sa clé, tirée pour lui seul et rangée dans le texte scellé de
 * la copie : sans la ligne, le fichier ne s'ouvre pas. Il est lié à sa copie et
 * à son rang, donc un fichier déplacé ne s'ouvre pas non plus.
 *
 * Un dossier naît sous `.pending` et ne prend sa place qu'une fois la ligne
 * écrite : un arrêt entre les deux se répare en ne relisant que `.pending`.
 */

const ROOT = '.evidence';
const PENDING = '.pending';
const KEY_BYTES = 32;
const COPY_ID = /^[0-9a-f]{24}$/;

/** Des octets CLAIRS, où qu'ils soient rangés. */
export type ClearBytes = { readonly size: number; readonly open: () => Promise<Readable | null> };

/** Ce que la copie retient d'un fichier : de quoi le rouvrir. */
export type SealedEvidenceFile = { readonly size: number; readonly key: string };

type Place = { readonly uploadRoot: string; readonly copyId: string };

const folderOf = ({ uploadRoot, copyId }: Place, ...under: readonly string[]): string => {
  if (!COPY_ID.test(copyId)) throw new Error('evidence copy id malformed');
  return path.join(uploadRoot, ROOT, ...under, copyId);
};
const placedFolder = (place: Place): string => folderOf(place);
const pendingFolder = (place: Place): string => folderOf(place, PENDING);

const bindingOf = (copyId: string, index: number): Buffer => Buffer.from(`meeshy:evidence-file:v1\n${copyId}\n${index}`, 'utf8');

const isMissing = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'ENOENT';

async function* counted(source: Readable, count: (bytes: number) => void): AsyncGenerator<Buffer> {
  for await (const chunk of source) {
    count((chunk as Buffer).length);
    yield chunk as Buffer;
  }
}

/** Scelle un fichier dans le dossier en attente de sa copie. Lève, sans rien laisser, si la source s'arrête avant la fin. */
export async function sealEvidenceFile({ uploadRoot, copyId, index, source }: Place & {
  readonly index: number;
  readonly source: ClearBytes;
}): Promise<SealedEvidenceFile> {
  const folder = pendingFolder({ uploadRoot, copyId });
  const target = path.join(folder, String(index));
  const key = randomBytes(KEY_BYTES);
  const clear = await source.open();
  if (!clear) throw new Error('evidence source vanished while it was sealed');

  await fs.mkdir(folder, { recursive: true, mode: 0o700 });
  let size = 0;
  try {
    const handle = await fs.open(target, 'wx', 0o600);
    try {
      const segments = sealSegments(counted(clear, (bytes) => { size += bytes; }), {
        mainKey: key, associatedData: bindingOf(copyId, index), ciphertextSegmentSize: DEFAULT_CIPHERTEXT_SEGMENT_SIZE,
      });
      for await (const segment of segments) await handle.writeFile(segment);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const written = (await fs.stat(target)).size;
    if (size !== source.size || written !== ciphertextSizeFor(size, DEFAULT_CIPHERTEXT_SEGMENT_SIZE)) {
      throw new Error('evidence source changed while it was sealed');
    }
  } catch (error) {
    clear.destroy();
    await fs.rm(target, { force: true });
    throw error;
  }
  return { size, key: key.toString('base64') };
}

/** Le dossier de la copie prend sa place. Déjà placé, ou copie sans fichier : rien à faire. */
export async function placeEvidenceFolder(uploadRoot: string, copyId: string): Promise<void> {
  await fs.rename(pendingFolder({ uploadRoot, copyId }), placedFolder({ uploadRoot, copyId })).catch((error: unknown) => {
    if (!isMissing(error)) throw error;
  });
}

/** Efface tout ce que la copie a sur le disque. Lève si un octet résiste. */
export async function eraseEvidenceFolder(uploadRoot: string, copyId: string): Promise<void> {
  await fs.rm(pendingFolder({ uploadRoot, copyId }), { recursive: true, force: true });
  await fs.rm(placedFolder({ uploadRoot, copyId }), { recursive: true, force: true });
}

export type PendingEvidence = { readonly copyId: string; readonly since: Date };

export async function pendingEvidenceFolders(uploadRoot: string): Promise<readonly PendingEvidence[]> {
  const folder = path.join(uploadRoot, ROOT, PENDING);
  const names = await fs.readdir(folder).catch((error: unknown) => {
    if (isMissing(error)) return [] as string[];
    throw error;
  });
  return Promise.all(names.filter((name) => COPY_ID.test(name)).map(async (copyId) => ({
    copyId,
    since: (await fs.stat(path.join(folder, copyId))).mtime,
  })));
}

/** Le premier segment s'ouvre AVANT le retour : un fichier altéré lève, il ne rend jamais un flux coupé. */
async function* resumed(first: IteratorResult<Buffer>, rest: AsyncGenerator<Buffer>): AsyncGenerator<Buffer> {
  if (first.done) return;
  yield first.value;
  yield* rest;
}

export async function openEvidenceFile({ uploadRoot, copyId, index, size, key, range }: Place & SealedEvidenceFile & {
  readonly index: number;
  /** Bornes incluses, comme une plage HTTP. */
  readonly range?: { readonly start: number; readonly end: number };
}): Promise<Readable> {
  const candidates = [placedFolder({ uploadRoot, copyId }), pendingFolder({ uploadRoot, copyId })].map((folder) => path.join(folder, String(index)));
  const present = await Promise.all(candidates.map((candidate) => fs.stat(candidate).then(() => true, () => false)));
  const file = candidates.find((_, position) => present[position]);
  if (!file) throw new Error('evidence file missing');

  const readCiphertext = async (start: number, end: number): Promise<Buffer> => {
    if (end <= start) return Buffer.alloc(0);
    const parts: Buffer[] = [];
    for await (const part of createReadStream(file, { start, end: end - 1 })) parts.push(part as Buffer);
    return Buffer.concat(parts);
  };
  const opened = openSealedRange({
    mainKey: Buffer.from(key, 'base64'),
    associatedData: bindingOf(copyId, index),
    ciphertextSegmentSize: DEFAULT_CIPHERTEXT_SEGMENT_SIZE,
    plaintextSize: size,
    readCiphertext,
    ...(range ? { range } : {}),
  });
  return Readable.from(resumed(await opened.next(), opened), { objectMode: false });
}
