import { describe, expect, test } from 'bun:test';

import { failureOf } from '@/test-support/kernel-bench';

import vectors from '../../../../../packages/shared/fixtures/kernel-crypto.vectors.json';

import { bytesOf, decodeBase64Url, encodeBase64Url, type Bytes } from './bytes';
import {
  cipherSize,
  KernelCryptoError,
  kek,
  newClientItemId,
  openManifest,
  openPart,
  openRecoveryKey,
  ownCategoryWrappingKey,
  recoveryWrappingKey,
  sealRecoveryKey,
  partCount,
  randomKey,
  sealManifest,
  sealPart,
  sealPlainPart,
  SEGMENT_SIZE,
  SEGMENTS_PER_PART,
  unwrapCategoryKey,
  unwrapItemKey,
  unwrapMasterKey,
  wrapCategoryKey,
  wrapItemKey,
  wrapMasterKey,
} from './kernel-crypto';
import { encodeManifest } from './kernel-manifest';

const fromHex = (hex: string): Bytes => bytesOf(hex.match(/../g)?.map((byte) => Number.parseInt(byte, 16)) ?? []);
const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Les vecteurs que Swift et Kotlin rejouent aussi : un élément gardé sur un iPhone s'ouvre sur le web, et l'inverse. */
describe('KernelCrypto — vecteurs croisés', () => {
  test('la KEK de chaque porte est celle des autres clients', async () => {
    for (const v of vectors.kek) expect(toHex(await kek(fromHex(vectors.exportKeyHex), v.target))).toBe(v.keyHex);
  });

  test("la clé d'un dossier à code propre est celle des autres clients", async () => {
    const v = vectors.ownCategoryWrappingKey;
    expect(toHex(await ownCategoryWrappingKey(fromHex(v.masterKeyHex), fromHex(v.categoryExportKeyHex), v.category))).toBe(v.keyHex);
  });

  test('la copie d’une clé de dossier s’ouvre avec la clé maîtresse seule, pour CE dossier et CETTE époque', async () => {
    const v = vectors.recoveryKey;
    const masterKey = fromHex(v.masterKeyHex);
    expect(toHex(await recoveryWrappingKey(masterKey, v.folder))).toBe(v.wrappingKeyHex);
    expect(toHex(await openRecoveryKey(v.sealed, masterKey, v.folder, v.epoch))).toBe(v.categoryKeyHex);
    const mine = await sealRecoveryKey(fromHex(v.categoryKeyHex), masterKey, v.folder, v.epoch);
    expect([mine.length, toHex(await openRecoveryKey(mine, masterKey, v.folder, v.epoch))]).toEqual([80, v.categoryKeyHex]);
    const refused = [openRecoveryKey(v.sealed, masterKey, 'IMAGE', v.epoch), openRecoveryKey(v.sealed, masterKey, v.folder, v.epoch + 1), openRecoveryKey(v.sealed, fromHex('33'.repeat(32)), v.folder, v.epoch), unwrapCategoryKey(v.sealed, masterKey, v.folder)];
    expect((await Promise.allSettled(refused)).map(({ status }) => status)).toEqual(refused.map(() => 'rejected'));
  });

  test("les clés scellées ailleurs s'ouvrent ici", async () => {
    const mk = vectors.wrappedMasterKey;
    expect(toHex(await unwrapMasterKey(mk.sealed, await kek(fromHex(vectors.exportKeyHex), mk.kekTarget)))).toBe(mk.masterKeyHex);
    const ck = vectors.wrappedCategoryKey;
    expect(toHex(await unwrapCategoryKey(ck.sealed, fromHex(ck.wrappingKeyHex), ck.category))).toBe(ck.categoryKeyHex);
    const dek = vectors.wrappedItemKey;
    expect(toHex(await unwrapItemKey(dek.sealed, fromHex(dek.categoryKeyHex), dek.clientItemId))).toBe(dek.dekHex);
  });

  test("un manifeste écrit par iOS s'ouvre ici avec toutes ses valeurs", async () => {
    const { sealed, dekHex, expected } = vectors.manifest;
    const manifest = await openManifest(sealed, fromHex(dekHex));
    expect({ ...manifest, thumbnail: toHex(manifest.thumbnail ?? new Uint8Array()) }).toEqual({
      name: expected.name,
      mimeType: expected.mimeType,
      plainSize: expected.plainSize,
      width: expected.width,
      height: expected.height,
      durationMs: expected.durationMs,
      thumbnail: expected.thumbnailHex,
      addedAtMs: expected.addedAtSecondsSince1970 * 1000,
      source: expected.source,
    });
  });

  test("un manifeste écrit ici garde la forme qu'iOS décode, valeurs absentes omises", () => {
    const json: unknown = JSON.parse(encodeManifest({ name: 'a.jpg', mimeType: 'image/jpeg', plainSize: 3, thumbnail: bytesOf([1, 2, 3]), addedAtMs: 1_765_307_200_500 }));
    expect(json).toEqual({ name: 'a.jpg', mimeType: 'image/jpeg', plainSize: 3, thumbnail: 'AQID', addedAt: 1_765_307_200.5 - 978_307_200 });
  });

  test("un segment scellé ailleurs s'ouvre ici", async () => {
    const { sealed, dekHex, plainHex } = vectors.singleSegmentPart;
    const plain = await openPart(decodeBase64Url(sealed) ?? new Uint8Array(), 0, plainHex.length / 2, fromHex(dekHex));
    expect(toHex(plain)).toBe(plainHex);
  });

  test("un contenu vide scellé ailleurs s'ouvre ici ; privé de son segment, il est refusé", async () => {
    const { sealed, dekHex } = vectors.emptyPart;
    expect((await openPart(decodeBase64Url(sealed) ?? new Uint8Array(1), 0, 0, fromHex(dekHex))).length).toBe(0);
    expect(await failureOf(openPart(new Uint8Array(), 0, 0, fromHex(dekHex)))).toBeInstanceOf(KernelCryptoError);
  });

  const { dekHex, plainPeriod, contents } = vectors.multiSegmentParts;
  const sha256 = async (bytes: Bytes): Promise<string> => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));

  const joined = (chunks: readonly Bytes[]): Bytes => new Uint8Array(Buffer.concat(chunks));

  /** Les segments que le fichier décrit, recomposés avec ses nonces : jamais par `sealPart`, qui tire les siens. */
  const sealedSegments = async ({ plainSize, nonceHex }: (typeof contents)[number]): Promise<readonly Bytes[]> => {
    const plain = new Uint8Array(plainSize).map((_, at) => at % plainPeriod);
    const key = await crypto.subtle.importKey('raw', fromHex(dekHex), 'AES-GCM', false, ['encrypt']);
    return Promise.all(
      nonceHex.map(async (hex, index) => {
        const iv = fromHex(hex);
        const additionalData = new TextEncoder().encode(`seg:${index}:${index === nonceHex.length - 1 ? 1 : 0}:v1`);
        const segment = plain.subarray(index * SEGMENT_SIZE, (index + 1) * SEGMENT_SIZE);
        return joined([iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, segment))]);
      }),
    );
  };
  const partsOf = (segments: readonly Bytes[]): readonly Bytes[] =>
    Array.from({ length: Math.ceil(segments.length / SEGMENTS_PER_PART) }, (_, part) => joined(segments.slice(part * SEGMENTS_PER_PART, (part + 1) * SEGMENTS_PER_PART)));
  const opened = (parts: readonly Bytes[], plainSize: number): Promise<Bytes> =>
    Promise.all(Array.from({ length: partCount(plainSize) }, (_, part) => openPart(parts[part] ?? new Uint8Array(), part, plainSize, fromHex(dekHex)))).then(joined);

  test("un contenu de plusieurs segments scellé ailleurs s'ouvre ici, à l'octet près", async () => {
    for (const content of contents) {
      const parts = partsOf(await sealedSegments(content));
      expect(await Promise.all(parts.map(async (part) => ({ sealedSize: part.length, sealedSha256Hex: await sha256(part) })))).toEqual(content.parts);
      expect(partCount(content.plainSize)).toBe(content.parts.length);
      expect(await sha256(await opened(parts, content.plainSize))).toBe(content.plainSha256Hex);
    }
  });

  test("un segment tronqué, retiré ou permuté n'ouvre rien", async () => {
    for (const content of contents) {
      const segments = await sealedSegments(content);
      const [first, second, ...rest] = segments;
      const last = segments.at(-1);
      if (!first || !second || !last) throw new Error('au moins deux segments');
      const altered = [[...segments.slice(0, -1), last.subarray(0, -1)], segments.slice(0, -1), [second, first, ...rest]];
      for (const chunks of altered) {
        expect(await failureOf(opened(partsOf(chunks), content.plainSize))).toBeInstanceOf(KernelCryptoError);
      }
    }
  });

  test('sans reste, tous les segments ont la même taille : seul leur rang refuse celui qui manque ou change de place', async () => {
    const full = contents.filter(({ plainSize }) => plainSize % SEGMENT_SIZE === 0);
    expect(full.length).toBeGreaterThan(0);
    for (const content of full) {
      const segments = await sealedSegments(content);
      const [first, second, ...rest] = segments;
      const [beforeLast, last] = segments.slice(-2);
      if (!first || !second || !beforeLast || !last) throw new Error('au moins deux segments');
      for (const chunks of [segments.slice(0, -1), [second, first, ...rest], [...segments.slice(0, -2), last, beforeLast]]) {
        expect(await failureOf(opened(partsOf(chunks), chunks.length * SEGMENT_SIZE))).toMatchObject({ failure: 'authentication' });
      }
    }
  });

  test("deux premières parts pleines de même taille, l'une seule, l'autre suivie d'une part, ne s'ouvrent pas l'une pour l'autre", async () => {
    const full = contents.filter(({ parts }) => parts[0]?.sealedSize === cipherSize(SEGMENTS_PER_PART * SEGMENT_SIZE));
    expect(full.map(({ parts }) => parts.length)).toEqual([2, 1]);
    for (const [at, content] of full.entries()) {
      const [first] = partsOf(await sealedSegments(content));
      const other = full[1 - at];
      if (!first || !other) throw new Error('deux contenus');
      expect(await failureOf(openPart(first, 0, other.plainSize, fromHex(dekHex)))).toMatchObject({ failure: 'authentication' });
    }
  });
});

describe('KernelCrypto — garanties', () => {
  test('chaque clé scellée a la forme que la passerelle exige', async () => {
    const [key, wrapping] = [randomKey(), randomKey()];
    const id = newClientItemId();
    expect(id).toMatch(/^[A-F0-9-]{36}$/);
    for (const sealed of [await wrapMasterKey(key, wrapping), await wrapCategoryKey(key, wrapping, 'IMAGE'), await wrapItemKey(key, wrapping, id)]) {
      expect(sealed).toMatch(/^[A-Za-z0-9_-]{80}$/);
    }
  });

  test('deux scellements de la même clé diffèrent : le nonce ne se répète pas', async () => {
    const [key, wrapping] = [randomKey(), randomKey()];
    expect(await wrapMasterKey(key, wrapping)).not.toBe(await wrapMasterKey(key, wrapping));
  });

  test("une DEK ne passe pas d'un élément à l'autre, ni une clé de dossier d'un dossier à l'autre", async () => {
    const [key, wrapping] = [randomKey(), randomKey()];
    expect(await failureOf(unwrapItemKey(await wrapItemKey(key, wrapping, 'A'), wrapping, 'B'))).toBeInstanceOf(KernelCryptoError);
    expect(await failureOf(unwrapCategoryKey(await wrapCategoryKey(key, wrapping, 'IMAGE'), wrapping, 'VIDEO'))).toBeInstanceOf(KernelCryptoError);
    expect(await failureOf(unwrapMasterKey(await wrapCategoryKey(key, wrapping, 'IMAGE'), wrapping))).toBeInstanceOf(KernelCryptoError);
  });

  test('une clé effacée ne scelle rien', async () => {
    expect(await failureOf(wrapMasterKey(new Uint8Array(32), randomKey()))).toBeInstanceOf(KernelCryptoError);
    expect(await failureOf(wrapMasterKey(randomKey(), new Uint8Array(32)))).toBeInstanceOf(KernelCryptoError);
  });

  test('un contenu de deux parts revient entier ; tronqué, permuté ou altéré, il est refusé', async () => {
    const size = 7 * SEGMENT_SIZE + 5;
    const plain = new Uint8Array(size).map((_, at) => at % 251);
    const blob = new Blob([plain]);
    const dek = randomKey();
    expect(partCount(size)).toBe(2);
    const parts = [await sealPart(blob, 0, dek), await sealPart(blob, 1, dek)] as const;
    expect(parts[0].length + parts[1].length).toBe(cipherSize(size));
    const opened = [await openPart(parts[0], 0, size, dek), await openPart(parts[1], 1, size, dek)];
    expect(Buffer.concat(opened).equals(Buffer.from(plain))).toBe(true);

    expect(await failureOf(openPart(parts[0].subarray(0, -1), 0, size, dek))).toBeInstanceOf(KernelCryptoError);
    expect(await failureOf(openPart(parts[0], 0, 7 * SEGMENT_SIZE, dek))).toBeInstanceOf(KernelCryptoError);
    expect(await failureOf(openPart(parts[1], 0, 5, dek))).toBeInstanceOf(KernelCryptoError);
    const altered = bytesOf(parts[1]);
    altered[20] = (altered[20] ?? 0) ^ 1;
    expect(await failureOf(openPart(altered, 1, size, dek))).toBeInstanceOf(KernelCryptoError);
  });

  test('une part ne se scelle qu’à la longueur que la taille du contenu impose (#26489)', async () => {
    const size = 7 * SEGMENT_SIZE + 5;
    const dek = randomKey();
    const sealing = (length: number, part: number, plainSize: number) => failureOf(sealPlainPart(new Uint8Array(length), part, plainSize, dek));
    for (const [length, part, plainSize] of [[4, 1, size], [6, 1, size], [0, 1, size], [7 * SEGMENT_SIZE - 1, 0, size], [1, 0, 0]] as const) {
      expect(await sealing(length, part, plainSize)).toBeInstanceOf(KernelCryptoError);
    }
    expect([await sealing(5, 1, size), await sealing(0, 0, 0)]).toEqual([null, null]);
  });

  test('un contenu vide garde un segment', async () => {
    const dek = randomKey();
    const part = await sealPart(new Blob([]), 0, dek);
    expect(part.length).toBe(28);
    expect((await openPart(part, 0, 0, dek)).length).toBe(0);
  });

  test('un manifeste scellé ne montre ni nom ni type', async () => {
    const sealed = await sealManifest({ name: 'passeport.pdf', mimeType: 'application/pdf', plainSize: 1, addedAtMs: 0 }, randomKey());
    expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain('pass');
  });

  test('la base64url refuse ce qui sort de son alphabet', () => {
    expect(decodeBase64Url('a+/=')).toBeNull();
    expect(encodeBase64Url(bytesOf([251, 255]))).toBe('-_8');
  });
});
