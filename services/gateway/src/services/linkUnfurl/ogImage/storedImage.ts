/**
 * LES OCTETS D'UNE IMAGE POUR L'APERÇU, ET SEULEMENT DU STOCKAGE (#21169).
 *
 * L'image d'aperçu d'une photo ou d'une vidéo se compose depuis le fichier que
 * la ligne du média désigne — jamais depuis une adresse qu'on irait chercher au
 * dehors : une colonne qui porte une adresse tierce n'a pas de clé, et rien ne
 * part sur le réseau (pas de requête forgée par une donnée d'utilisateur).
 *
 * Un fichier SCELLÉ au repos ne sert pas : l'adresse nue d'un média ne le sert
 * jamais (`routes/attachments/download.ts`), l'aperçu ne l'ouvre pas davantage.
 * Absent, scellé, trop lourd ou seau muet : `null`, et l'image garde le fond de
 * la graine.
 */

import path from 'node:path';
import { pipeline, Transform, type Readable } from 'node:stream';
import { isMediaStorageKey } from '../../attachments/mediaUrlNormalization';
import { isSafeStorageKey } from '../../storage/objects/MediaObjectStore';
import {
  atRestSealingOf,
  isBucketUnavailable,
  locateStoredBytes,
  uploadRootOf,
  type StoredBytesSource
} from '../../../routes/attachments/storedBytes';
import type { OgImageLoader } from './compose';

/** Au-delà, l'image ne se décode pas pour un aperçu : la variante ≤ 1200 px est toujours bien plus légère. */
export const OG_SOURCE_IMAGE_BYTES_MAX = 25_000_000;

const STREAM_ROUTE = /^(?:https?:\/\/[^/]+)?\/api\/v1\/attachments\/file\/([^?#]+)$/i;

/**
 * La clé de stockage qu'une colonne de média désigne : une clé de média — datée, ou sous une
 * racine non datée de contenu comme `snapshots/` (#21367) — ou l'adresse de flux de la passerelle.
 */
export function storageKeyOfMediaUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  if (isMediaStorageKey(trimmed)) return isSafeStorageKey(trimmed) ? trimmed : null;
  const encoded = STREAM_ROUTE.exec(trimmed)?.[1];
  if (encoded === undefined) return null;
  try {
    const key = decodeURIComponent(encoded);
    return isSafeStorageKey(key) ? key : null;
  } catch {
    return null;
  }
}

async function readCapped(stream: Readable, max: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const piece = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += piece.length;
    if (size > max) {
      stream.destroy();
      return null;
    }
    chunks.push(piece);
  }
  return Buffer.concat(chunks);
}

/** Les octets d'un fichier du stockage, par sa clé : absent, scellé, plus lourd que `max` ou seau muet, `null`. */
export type StoredMediaBytesReader = (key: string) => Promise<Buffer | null>;

export function storedMediaBytesReader(source: StoredBytesSource = {}, max = OG_SOURCE_IMAGE_BYTES_MAX): StoredMediaBytesReader {
  return async (key) => {
    if (!isSafeStorageKey(key)) return null;
    const filePath = path.join(uploadRootOf(source), key);
    if ((await atRestSealingOf(filePath, source)).kind === 'sealed') return null;
    const stored = await locateStoredBytes(filePath, source);
    if (stored === null || isBucketUnavailable(stored) || stored.size > max) return null;
    const stream = await stored.open();
    return stream === null ? null : readCapped(stream, max);
  };
}

/** Un fichier du stockage servi en flux, avec sa taille connue d'avance. */
export type StoredMediaStream = { readonly stream: Readable; readonly size: number };
export type StoredMediaStreamReader = (key: string) => Promise<StoredMediaStream | null>;

/** Coupe le flux s'il dépasse la taille annoncée : le stockage ne fait pas foi sur ce qu'il envoie. */
function cappedAt(max: number): Transform {
  let size = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      done(size > max ? new Error('stored media larger than announced') : null, size > max ? undefined : chunk);
    }
  });
}

/**
 * Le même fichier que `storedMediaBytesReader`, sous les mêmes refus, mais servi EN FLUX (#24427) :
 * une porte anonyme qui rendrait un tampon tiendrait jusqu'à `max` octets en mémoire par requête.
 */
export function storedMediaStreamReader(source: StoredBytesSource = {}, max = OG_SOURCE_IMAGE_BYTES_MAX): StoredMediaStreamReader {
  return async (key) => {
    if (!isSafeStorageKey(key)) return null;
    const filePath = path.join(uploadRootOf(source), key);
    if ((await atRestSealingOf(filePath, source)).kind === 'sealed') return null;
    const stored = await locateStoredBytes(filePath, source);
    if (stored === null || isBucketUnavailable(stored) || stored.size > max) return null;
    const stream = await stored.open();
    if (stream === null) return null;
    const capped = cappedAt(stored.size);
    // Un lecteur qui s'en va, une erreur ou un dépassement ferment les deux bouts ; l'erreur se lit sur `capped`.
    pipeline(stream, capped, () => undefined);
    return { stream: capped, size: stored.size };
  };
}

export function storedMediaImageLoader(source: StoredBytesSource = {}, max = OG_SOURCE_IMAGE_BYTES_MAX): OgImageLoader {
  const read = storedMediaBytesReader(source, max);
  return (ref) => read(ref.key);
}
