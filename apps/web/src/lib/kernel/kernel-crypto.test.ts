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
  ownCategoryWrappingKey,
  partCount,
  randomKey,
  sealManifest,
  sealPart,
  SEGMENT_SIZE,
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
