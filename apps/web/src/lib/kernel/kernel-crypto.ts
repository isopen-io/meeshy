import { bytesOf, concatBytes, decodeBase64Url, encodeBase64Url, utf8, wipe, type Bytes } from './bytes';
import { KernelFileChanged } from './kernel-laws';
import { decodeManifest, encodeManifest, type KernelManifest } from './kernel-manifest';

/**
 * My Kernel — la cryptographie de l'appareil, fil à fil avec `KernelCrypto` d'iOS et d'Android (vecteurs communs :
 * `packages/shared/fixtures/kernel-crypto.vectors.json`). HKDF-SHA256 (RFC 5869) et AES-256-GCM (NIST SP 800-38D) de
 * WebCrypto, nonce de 96 bits tiré au hasard à chaque scellement.
 *
 * code ──OPAQUE──▶ export_key ──HKDF──▶ KEK ──▶ MK ──▶ CK(dossier) ──▶ DEK(élément) ──▶ manifeste + segments de 1 Mio
 *
 * Les données associées nomment ce qui est scellé : une clé de dossier ne se rejoue pas comme clé maîtresse, un segment
 * ne change ni de place ni de rang, une DEK ne passe pas d'un élément à l'autre.
 */
export const VAULT = 'VAULT';
export const SEGMENT_SIZE = 1_048_576;
export const SEAL_OVERHEAD = 28;
export const SEGMENTS_PER_PART = 7;
export const MAX_PARTS = 512;
export const MAX_PLAIN_SIZE = MAX_PARTS * SEGMENTS_PER_PART * SEGMENT_SIZE;

const SEALED_SEGMENT_SIZE = SEGMENT_SIZE + SEAL_OVERHEAD;
const KEY_SIZE = 32;
const NONCE_SIZE = 12;
const SALT = utf8('meeshy-kernel/v1');

/** Jamais une clé, un texte clair ni des octets dans le message. */
export class KernelCryptoError extends Error {
  constructor(readonly failure: 'malformed' | 'authentication') {
    super(`kernel crypto: ${failure}`);
  }
}

const malformed = (): KernelCryptoError => new KernelCryptoError('malformed');

export const randomKey = (): Bytes => crypto.getRandomValues(new Uint8Array(KEY_SIZE));

/** Même forme que les apps : l'AAD d'une DEK porte cet identifiant tel quel. */
export const newClientItemId = (): string => crypto.randomUUID().toUpperCase();

async function derive(ikm: Bytes, info: string): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: SALT, info: utf8(info) }, key, KEY_SIZE * 8));
}

/** La KEK d'une porte (`VAULT` ou un dossier), dérivée de l'export_key OPAQUE (64 octets). */
export const kek = (exportKey: Bytes, target: string): Promise<Bytes> => derive(exportKey, `kek:${target}`);

/** La clé qui scelle celle d'un dossier à code propre : il faut la clé maîtresse ET le code du dossier. Une copie sous la clé maîtresse seule l'accompagne (`sealRecoveryKey`). */
export async function ownCategoryWrappingKey(masterKey: Bytes, categoryExportKey: Bytes, category: string): Promise<Bytes> {
  const ikm = concatBytes(masterKey, categoryExportKey);
  try {
    return await derive(ikm, `ck-own:${category}`);
  } finally {
    wipe(ikm);
  }
}

/**
 * La copie de la clé d'un dossier à code propre, sous la clé maîtresse SEULE (#26902) : le code du Kernel suffit alors à
 * rouvrir ce dossier, donc à lui poser un autre code ou à le lui retirer. Clé dérivée pour ce seul usage (RFC 5869, `info`),
 * données associées liées au dossier et à l'époque du coffre : elle ne passe ni pour l'enveloppe d'un dossier qui hérite, ni
 * d'un dossier à l'autre, ni d'un coffre recréé à l'ancien.
 */
export const recoveryWrappingKey = (masterKey: Bytes, category: string): Promise<Bytes> => derive(live(masterKey), `ck-recovery:${category}`);

const recoveryAad = (category: string, epoch: number): string => `ck-recovery:${category}:${epoch}:v1`;

export async function sealRecoveryKey(categoryKey: Bytes, masterKey: Bytes, category: string, epoch: number): Promise<string> {
  const wrapping = await recoveryWrappingKey(masterKey, category);
  try {
    return await sealKey(categoryKey, wrapping, recoveryAad(category, epoch));
  } finally {
    wipe(wrapping);
  }
}

export async function openRecoveryKey(sealed: string, masterKey: Bytes, category: string, epoch: number): Promise<Bytes> {
  const wrapping = await recoveryWrappingKey(masterKey, category);
  try {
    return await openKey(sealed, wrapping, recoveryAad(category, epoch));
  } finally {
    wipe(wrapping);
  }
}

/** Une clé déjà effacée ne scelle rien et ne s'enveloppe pas. */
const live = (key: Bytes): Bytes => {
  if (key.length !== KEY_SIZE || key.every((byte) => byte === 0)) throw malformed();
  return key;
};

const aesKey = (key: Bytes, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> => crypto.subtle.importKey('raw', live(key), 'AES-GCM', false, [usage]);

const gcm = (iv: Bytes, aad: string) => ({ name: 'AES-GCM', iv, additionalData: utf8(aad), tagLength: 128 }) as const;

async function sealWith(key: CryptoKey, plain: Bytes, aad: string): Promise<Bytes> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_SIZE));
  return concatBytes(nonce, new Uint8Array(await crypto.subtle.encrypt(gcm(nonce, aad), key, plain)));
}

async function openWith(key: CryptoKey, sealed: Bytes, aad: string): Promise<Bytes> {
  if (sealed.length < SEAL_OVERHEAD) throw malformed();
  try {
    return new Uint8Array(await crypto.subtle.decrypt(gcm(sealed.subarray(0, NONCE_SIZE), aad), key, sealed.subarray(NONCE_SIZE)));
  } catch {
    throw new KernelCryptoError('authentication');
  }
}

export const sealText = async (plain: Bytes, key: Bytes, aad: string): Promise<string> => encodeBase64Url(await sealWith(await aesKey(key, 'encrypt'), plain, aad));

export const openText = async (sealed: string, key: Bytes, aad: string): Promise<Bytes> => {
  const bytes = decodeBase64Url(sealed);
  if (bytes === null) throw malformed();
  return openWith(await aesKey(key, 'decrypt'), bytes, aad);
};

export const sealKey = async (secret: Bytes, wrapping: Bytes, aad: string): Promise<string> => sealText(live(secret), wrapping, aad);

export const openKey = async (sealed: string, key: Bytes, aad: string): Promise<Bytes> => live(await openText(sealed, key, aad));

export const wrapMasterKey = (masterKey: Bytes, wrapping: Bytes): Promise<string> => sealKey(masterKey, wrapping, 'mk:v1');
export const unwrapMasterKey = (wrapped: string, wrapping: Bytes): Promise<Bytes> => openKey(wrapped, wrapping, 'mk:v1');
export const wrapCategoryKey = (categoryKey: Bytes, wrapping: Bytes, category: string): Promise<string> => sealKey(categoryKey, wrapping, `ck:${category}:v1`);
export const unwrapCategoryKey = (wrapped: string, wrapping: Bytes, category: string): Promise<Bytes> => openKey(wrapped, wrapping, `ck:${category}:v1`);
export const wrapItemKey = (dek: Bytes, categoryKey: Bytes, clientItemId: string): Promise<string> => sealKey(dek, categoryKey, `dek:${clientItemId}:v1`);
export const unwrapItemKey = (wrapped: string, categoryKey: Bytes, clientItemId: string): Promise<Bytes> => openKey(wrapped, categoryKey, `dek:${clientItemId}:v1`);

export const sealManifest = (manifest: KernelManifest, dek: Bytes): Promise<string> => sealText(utf8(encodeManifest(manifest)), dek, 'manifest:v1');

/** Strict (#26489) : un octet remplacé en silence donnerait un objet à une ligne que l'iPhone n'ouvre pas. */
export const openManifestText = async (sealed: string, dek: Bytes): Promise<string> =>
  new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await openText(sealed, dek, 'manifest:v1'));

export async function openManifest(sealed: string, dek: Bytes): Promise<KernelManifest> {
  const manifest = decodeManifest(await openManifestText(sealed, dek));
  if (manifest === null) throw malformed();
  return manifest;
}

/** Au moins un segment, même vide. */
export const segmentCount = (plainSize: number): number => Math.max(1, Math.ceil(plainSize / SEGMENT_SIZE));
export const partCount = (plainSize: number): number => Math.ceil(segmentCount(plainSize) / SEGMENTS_PER_PART);
export const cipherSize = (plainSize: number): number => plainSize + segmentCount(plainSize) * SEAL_OVERHEAD;

const segmentAad = (index: number, count: number): string => `seg:${index}:${index === count - 1 ? 1 : 0}:v1`;

const segmentsOf = (part: number, plainSize: number) => {
  const count = segmentCount(plainSize);
  const first = part * SEGMENTS_PER_PART;
  if (!Number.isInteger(part) || part < 0 || first >= count) throw malformed();
  const length = Math.min(SEGMENTS_PER_PART, count - first);
  const plainLength = Math.min((first + length) * SEGMENT_SIZE, plainSize) - first * SEGMENT_SIZE;
  return { count, indexes: Array.from({ length }, (_, at) => first + at), plainLength };
};

/** Lit UNE part : la mémoire reste bornée à elle, quelle que soit la taille de la source. Illisible, ou d'une autre longueur, le fichier n'est plus celui qu'on a choisi. */
export async function readPart(source: Blob, part: number): Promise<Bytes> {
  const { plainLength } = segmentsOf(part, source.size);
  const plain = await (async () => new Uint8Array(await source.slice(part * SEGMENTS_PER_PART * SEGMENT_SIZE, (part + 1) * SEGMENTS_PER_PART * SEGMENT_SIZE).arrayBuffer()))().catch(() => null);
  if (plain?.length === plainLength) return plain;
  wipe(plain);
  throw new KernelFileChanged();
}

/** Scelle une part déjà lue d'un contenu de `plainSize` octets. D'une autre longueur, elle ne se rouvrirait pas : elle échoue. */
export async function sealPlainPart(plain: Bytes, part: number, plainSize: number, dek: Bytes): Promise<Bytes> {
  const { count, indexes, plainLength } = segmentsOf(part, plainSize);
  if (plain.length !== plainLength) throw malformed();
  const key = await aesKey(dek, 'encrypt');
  return concatBytes(...(await Promise.all(indexes.map((index, at) => sealWith(key, plain.subarray(at * SEGMENT_SIZE, (at + 1) * SEGMENT_SIZE), segmentAad(index, count))))));
}

/** `read` voit les octets qui vont être scellés. */
export async function sealPart(source: Blob, part: number, dek: Bytes, read: (plain: Bytes) => Promise<void> = async () => undefined): Promise<Bytes> {
  const plain = await readPart(source, part);
  try {
    await read(plain);
    return await sealPlainPart(plain, part, source.size, dek);
  } finally {
    wipe(plain);
  }
}

/**
 * Ouvre une part d'un contenu de `plainSize` octets — taille lue dans un manifeste DÉCHIFFRÉ, jamais servie. Une part
 * tronquée, rallongée ou déplacée échoue.
 */
export async function openPart(sealed: Uint8Array, part: number, plainSize: number, dek: Bytes): Promise<Bytes> {
  const { count, indexes, plainLength } = segmentsOf(part, plainSize);
  if (sealed.length !== plainLength + indexes.length * SEAL_OVERHEAD) throw malformed();
  const key = await aesKey(dek, 'decrypt');
  const plain = await Promise.all(
    indexes.map((index, at) => openWith(key, bytesOf(sealed.subarray(at * SEALED_SEGMENT_SIZE, (at + 1) * SEALED_SEGMENT_SIZE)), segmentAad(index, count))),
  );
  try {
    return concatBytes(...plain);
  } finally {
    wipe(...plain);
  }
}
