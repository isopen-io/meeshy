import { decodeBase64, encodeBase64, type Bytes } from './bytes';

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
};

/** 2001-01-01T00:00:00Z, l'origine des dates de Foundation. */
const REFERENCE_DATE_SECONDS = 978_307_200;

export function encodeManifest(manifest: KernelManifest): string {
  const { addedAtMs, thumbnail, ...rest } = manifest;
  return JSON.stringify({
    ...rest,
    ...(thumbnail === undefined ? {} : { thumbnail: encodeBase64(thumbnail) }),
    addedAt: addedAtMs / 1000 - REFERENCE_DATE_SECONDS,
  });
}

const numberAt = (value: Record<string, unknown>, key: string): number | undefined => {
  const field = value[key];
  return typeof field === 'number' && Number.isFinite(field) && field >= 0 ? field : undefined;
};

const optional = <K extends string, V>(key: K, value: V | null | undefined) => (value === null || value === undefined ? {} : ({ [key]: value } as Record<K, V>));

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
  const { name, mimeType, addedAt, thumbnail, source } = value;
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
  };
}
