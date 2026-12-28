import { KERNEL_KEPT_VERSION, paddedKeptManifestSize, type KernelKeptCommunityLink, type KernelKeptMessageBody, type KernelKeptPostLink } from '@meeshy/shared/types/kernel-kept';

import { decodeBase64, encodeBase64, utf8, type Bytes } from './bytes';

/** Un message entier (#26055), ou le lien d'une publication ou d'une communauté (#26059). */
export type KernelKeptDraft =
  | { readonly kind: 'message'; readonly body: KernelKeptMessageBody }
  | { readonly kind: 'post'; readonly body: KernelKeptPostLink }
  | { readonly kind: 'community'; readonly body: KernelKeptCommunityLink };

/** Le manifeste d'un élément gardé passe 1 Mio : il ne part pas. */
export class KernelManifestTooLarge extends RangeError {
  constructor() {
    super('kernel manifest too large');
  }
}

/**
 * Ce que la passerelle ne voit JAMAIS : le nom, le type, les dimensions, la durée, la vignette. Scellé sous la DEK de
 * l'élément. Même JSON que `KernelManifest` d'iOS et d'Android : `addedAt` en SECONDES depuis le 2001-01-01,
 * `thumbnail` en base64 STANDARD, les valeurs absentes omises.
 */
export type KernelManifest = {
  readonly name: string;
  readonly mimeType: string;
  readonly plainSize: number;
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
  /** JPEG de 256 px au plus. */
  readonly thumbnail?: Bytes;
  readonly addedAtMs: number;
  readonly source?: string;
  /** La marque de son contenu (#26489), pour reconnaître le même objet. Scellée ici, elle ne sort jamais ailleurs. */
  readonly object?: string;
  /** Présent, le manifeste EST l'élément : le relire passe par `readKernelKept`. */
  readonly kept?: KernelKeptDraft;
};

/** 2001-01-01T00:00:00Z, l'origine des dates de Foundation. */
const REFERENCE_DATE_SECONDS = 978_307_200;

/** Un palier de taille : la passerelle ne devine ni le genre ni la longueur de ce qui est gardé. */
function padded(manifest: Readonly<Record<string, unknown>>): string {
  const bytes = utf8(JSON.stringify({ ...manifest, pad: '' })).length;
  const size = paddedKeptManifestSize(bytes);
  if (size === null) throw new KernelManifestTooLarge();
  return JSON.stringify({ ...manifest, pad: ' '.repeat(size - bytes) });
}

export function encodeManifest(manifest: KernelManifest): string {
  const { addedAtMs, thumbnail, kept, ...rest } = manifest;
  const written = {
    ...rest,
    ...(thumbnail === undefined ? {} : { thumbnail: encodeBase64(thumbnail) }),
    addedAt: addedAtMs / 1000 - REFERENCE_DATE_SECONDS,
  };
  return kept === undefined ? JSON.stringify(written) : padded({ ...written, kept: { v: KERNEL_KEPT_VERSION, ...kept } });
}

const numberAt = (value: Record<string, unknown>, key: string): number | undefined => {
  const field = value[key];
  return typeof field === 'number' && Number.isFinite(field) && field >= 0 ? field : undefined;
};

/** Une valeur absente ne s'écrit pas : ni nul, ni clé vide. */
export const optional = <K extends string, V>(key: K, value: V | null | undefined): Partial<Record<K, V>> => (value === null || value === undefined ? {} : ({ [key]: value } as Record<K, V>));

/** `null` pour un JSON qui n'est pas un manifeste. */
export function decodeManifest(json: string): KernelManifest | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const { name, mimeType, addedAt, thumbnail, source, object } = value;
  const plainSize = numberAt(value, 'plainSize');
  if (typeof name !== 'string' || typeof mimeType !== 'string' || typeof addedAt !== 'number') return null;
  if (plainSize === undefined || !Number.isSafeInteger(plainSize)) return null;
  return {
    name,
    mimeType,
    plainSize,
    addedAtMs: Math.round((addedAt + REFERENCE_DATE_SECONDS) * 1000),
    ...optional('width', numberAt(value, 'width')),
    ...optional('height', numberAt(value, 'height')),
    ...optional('durationMs', numberAt(value, 'durationMs')),
    ...optional('thumbnail', typeof thumbnail === 'string' ? decodeBase64(thumbnail) : null),
    ...optional('source', typeof source === 'string' ? source : null),
    ...optional('object', typeof object === 'string' ? object : null),
  };
}
