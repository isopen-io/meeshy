import { KERNEL_KEPT_MIME_TYPE, KERNEL_KEPT_NAME, kernelPartCount, paddedKeptContentSize, readKernelKept, type KernelKeptMessageBody } from '@meeshy/shared/types/kernel-kept';

import type { SavableMedia } from '@/lib/media/save-piece';
import { participantAvatarOf } from '@/lib/view/conversation';

import { encodeBase64, type Bytes } from './bytes';
import { kernelMessage, type KernelIncoming } from './kernel-incoming';
import { composeKept, type KeptBodyDraft } from './kernel-kept-compose';
import type { KernelKeptSource } from './kernel-kept-source';
import type { KernelProblem } from './kernel-laws';
import { encodeManifest, KernelManifestTooLarge } from './kernel-manifest';

/** Un fichier du message, lu EN MÉMOIRE : jamais un cache, jamais un stockage du navigateur. */
export type KeptFile = { readonly blob: Blob; readonly thumbnail?: Bytes };
export type KeptFileReader = (media: SavableMedia, options: { readonly signal: AbortSignal; readonly withThumbnail: boolean }) => Promise<KeptFile | KernelProblem>;
/** `portrait` : le visage de l'auteur, en petit ; absent, la copie s'en passe. */
export type KeptReaders = { readonly file: KeptFileReader; readonly portrait: (address: string) => Promise<Bytes | undefined> };

/** Au-delà, un message de vingt photos n'aurait plus de place pour son texte (`KernelKeptDraft` d'iOS). */
const MAX_PREVIEWS = 4;
const PADDING_CHUNK = 1024 * 1024;

const zeros = (count: number): readonly Blob[] => {
  const chunk = new Blob([new Uint8Array(PADDING_CHUNK)]);
  return Array.from({ length: Math.ceil(count / PADDING_CHUNK) }, (_, index) => chunk.slice(0, Math.min(PADDING_CHUNK, count - index * PADDING_CHUNK)));
};

/** Un fichier après l'autre : décoder vingt photos d'un coup viderait la mémoire d'un téléphone. Tous, ou aucun. */
async function readAll(media: readonly SavableMedia[], read: KeptFileReader, signal: AbortSignal): Promise<readonly KeptFile[] | KernelProblem> {
  const files: KeptFile[] = [];
  for (const [index, one] of media.entries()) {
    const file = await read(one, { signal, withThumbnail: index < MAX_PREVIEWS });
    if (typeof file === 'string') return file;
    if (file.blob.size === 0) return 'generic';
    files.push(file);
  }
  return files;
}

/** Un sondage sans ses réponses n'en est pas la copie : elles viennent, ou rien ne se garde. */
async function withPoll(source: KernelKeptSource, signal: AbortSignal): Promise<KernelKeptSource | KernelProblem> {
  const { message, poll, readPoll } = source;
  if (poll !== undefined || message.messageType.toLowerCase() !== 'poll') return source;
  const read = readPoll === undefined ? 'generic' : await readPoll(signal);
  return typeof read === 'string' ? read : { ...source, poll: read };
}

/** Ni texte, ni pièce, ni lieu, ni sondage, ni sticker : pour le fil aussi, ce message n'existe plus (`attachment:deleted`). */
const isBare = ({ text, pieces, place, poll, sticker = {} }: KeptBodyDraft): boolean =>
  text === undefined && pieces.length === 0 && place === undefined && poll === undefined && Object.keys(sticker).length === 0;

type Pictures = { readonly files: readonly KeptFile[]; readonly portrait: Bytes | undefined };

const placed = (draft: KeptBodyDraft, { files, portrait }: Pictures, withPreviews: boolean): KernelKeptMessageBody => {
  const offsets = files.map((_, index) => files.slice(0, index).reduce((sum, { blob }) => sum + blob.size, 0));
  return {
    ...draft,
    author: { ...draft.author, ...(withPreviews && portrait !== undefined ? { avatar: encodeBase64(portrait) } : {}) },
    pieces: draft.pieces.map((piece, index) => {
      const file = files[index];
      const thumbnail = withPreviews ? file?.thumbnail : undefined;
      return { ...piece, offset: offsets[index] ?? 0, size: file?.blob.size ?? 0, ...(thumbnail === undefined ? {} : { preview: encodeBase64(thumbnail) }) };
    }),
  };
};

/** Le manifeste tel qu'il partira ; `null` : il ne tient pas dans son plafond. */
function written(body: KernelKeptMessageBody, plainSize: number, addedAtMs: number): string | null {
  try {
    return encodeManifest({ name: KERNEL_KEPT_NAME, mimeType: KERNEL_KEPT_MIME_TYPE, plainSize, addedAtMs, kept: { kind: 'message', body } });
  } catch (error) {
    if (error instanceof KernelManifestTooLarge) return null;
    throw error;
  }
}

/** Les vignettes et le visage partent tous avant qu'un texte trop long soit refusé ; rien d'autre ne se coupe jamais. */
function fitting(draft: KeptBodyDraft, pictures: Pictures, plainSize: number, addedAtMs: number): { readonly body: KernelKeptMessageBody; readonly json: string } | null {
  for (const withPreviews of [true, false]) {
    const body = placed(draft, pictures, withPreviews);
    const json = written(body, plainSize, addedAtMs);
    if (json !== null) return { body, json };
  }
  return null;
}

/**
 * Fige un message et lit ses fichiers (#26055, `KernelKeptPreparer` d'iOS) : tous, ou rien. Ce qui en sort ne change plus,
 * et s'est déjà relu par le contrat commun : ce que ce client écrit, les autres l'ouvrent.
 */
export async function prepareKept(source: KernelKeptSource, read: KeptReaders, signal: AbortSignal): Promise<KernelIncoming | KernelProblem> {
  const { keptAtMs, recheck } = source;
  const refusal = recheck();
  if (refusal !== null) return `kept:${refusal}`;
  const whole = await withPoll(source, signal);
  if (typeof whole === 'string') return whole;
  const { body: draft, media } = composeKept(whole);
  if (isBare(draft)) return 'kept:gone';
  if (paddedKeptContentSize(media.reduce((sum, { fileSize = 0 }) => sum + fileSize, 0)) === null) return 'message-too-large';
  const address = participantAvatarOf(source.message.sender);
  const portrait = address === undefined ? undefined : await read.portrait(address);
  const files = await readAll(media, read.file, signal);
  if (typeof files === 'string') return files;

  const bytes = files.reduce((sum, { blob }) => sum + blob.size, 0);
  const plainSize = paddedKeptContentSize(bytes);
  if (plainSize === null) return 'message-too-large';
  const fit = fitting(draft, { files, portrait }, plainSize, keptAtMs);
  if (fit === null) return 'message-too-large';
  const reading = readKernelKept(fit.json, kernelPartCount(plainSize));
  if (reading.state !== 'ok' || reading.kind !== 'message') return 'generic';

  const content = new Blob([...files.map(({ blob }) => blob), ...zeros(plainSize - bytes)]);
  return kernelMessage({ body: fit.body, keptAtMs, recheck }, content);
}
