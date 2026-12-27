import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { readKernelKept } from '../types/kernel-kept';

type Sealed = {
  readonly masterKeyHex: string;
  readonly wrappedFolderKey: string;
  readonly clientItemId: string;
  readonly wrappedDek: string;
  readonly encryptedManifest: string;
  readonly partCount: number;
  readonly parts: readonly string[];
  readonly text: string;
  readonly pieces: readonly string[];
};

type TwoParts = Omit<Sealed, 'parts' | 'text' | 'pieces'> & {
  readonly pieceSizes: readonly number[];
  readonly segments: readonly (readonly string[])[];
  readonly partHashes: readonly string[];
};

type SealedLinks = Pick<Sealed, 'masterKeyHex' | 'wrappedFolderKey'> & {
  readonly links: readonly (Pick<Sealed, 'clientItemId' | 'wrappedDek' | 'encryptedManifest' | 'partCount'> & {
    readonly part: string; readonly kind: string; readonly id: string; readonly type?: string; readonly keptAt: string;
  })[];
};

const SEGMENT = 1_048_576;
const SEGMENTS_PER_PART = 7;

const open = (key: Buffer, sealed: string, aad: string): Buffer => {
  const bytes = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
};

/** Écrits par les clients eux-mêmes (`KernelKeptCrossClientTests.swift`, `KernelKeptCrossClientTest.kt`, `kernel-kept-sealed.test.ts`), jamais à la main. */
describe('un message gardé scellé par un client s’ouvre selon le contrat partagé (#26055)', () => {
  /** `-4kib` : écrits avant que le plancher du manifeste passe de 4 à 8 Kio. Un élément déjà gardé se lit toujours. */
  it.each([
    ['swift', 8192], ['kotlin', 8192], ['web', 8192], ['swift-4kib', 4096], ['kotlin-4kib', 4096],
  ] as const)('%s', (client, manifestBytes) => {
    const sealed: Sealed = JSON.parse(readFileSync(new URL(`../fixtures/kernel-kept-sealed/${client}.json`, import.meta.url), 'utf8'));
    const folderKey = open(Buffer.from(sealed.masterKeyHex, 'hex'), sealed.wrappedFolderKey, 'ck:KEPT:v1');
    const dek = open(folderKey, sealed.wrappedDek, `dek:${sealed.clientItemId}:v1`);
    const manifest = open(dek, sealed.encryptedManifest, 'manifest:v1');
    expect(manifest.length).toBe(manifestBytes);
    const reading = readKernelKept(manifest.toString('utf8'), sealed.partCount);
    if (reading.state !== 'ok') throw new Error(reading.state);

    const content = open(dek, sealed.parts[0]!, 'seg:0:1:v1');
    expect(content.length).toBe(reading.plainSize);
    expect(reading.body.text?.content).toBe(sealed.text);
    expect(reading.body.pieces.map(({ offset, size }) => content.subarray(offset, offset + size).toString('base64url'))).toEqual(sealed.pieces);
  });

  it.each(['swift', 'kotlin'])('%s, un signet de publication et un de communauté (#26059)', (client) => {
    const sealed: SealedLinks = JSON.parse(readFileSync(new URL(`../fixtures/kernel-kept-sealed/${client}-links.json`, import.meta.url), 'utf8'));
    const folderKey = open(Buffer.from(sealed.masterKeyHex, 'hex'), sealed.wrappedFolderKey, 'ck:KEPT:v1');
    expect(sealed.links.map(({ kind }) => kind)).toEqual(['post', 'community']);
    sealed.links.forEach((item) => {
      const dek = open(folderKey, item.wrappedDek, `dek:${item.clientItemId}:v1`);
      const manifest = open(dek, item.encryptedManifest, 'manifest:v1');
      expect(manifest.length).toBe(8192);
      const ref = item.kind === 'post' ? { postId: item.id, type: item.type } : { communityId: item.id };
      expect(readKernelKept(manifest.toString('utf8'), item.partCount)).toEqual({ state: 'ok', kind: item.kind, plainSize: 4096, body: { keptAt: item.keptAt, ref } });
      expect(open(dek, item.part, 'seg:0:1:v1').equals(Buffer.alloc(4096))).toBe(true);
    });
  });

  /**
   * Un contenu de DEUX parts pèse plus de 7 Mio : le fixture n'en garde que l'aléa et l'étiquette de chaque segment, et
   * l'empreinte de chaque part. Le clair suit une règle connue, le chiffré se recompose donc à l'octet près.
   */
  it.each(['swift', 'kotlin', 'web'])('%s, en deux parts, dans leur ordre et jusqu’à leur fin', (client) => {
    const sealed: TwoParts = JSON.parse(readFileSync(new URL(`../fixtures/kernel-kept-sealed/${client}-two-parts.json`, import.meta.url), 'utf8'));
    const folderKey = open(Buffer.from(sealed.masterKeyHex, 'hex'), sealed.wrappedFolderKey, 'ck:KEPT:v1');
    const dek = open(folderKey, sealed.wrappedDek, `dek:${sealed.clientItemId}:v1`);
    const reading = readKernelKept(open(dek, sealed.encryptedManifest, 'manifest:v1').toString('utf8'), sealed.partCount);
    if (reading.state !== 'ok') throw new Error(reading.state);
    const { plainSize } = reading;
    expect(sealed.partCount).toBe(2);
    expect(reading.body.pieces.map(({ size }) => size)).toEqual(sealed.pieceSizes);

    const pieces = sealed.pieceSizes.map((size, rank) => Buffer.from(Uint8Array.from({ length: size }, (_, i) => i * 31 + Math.floor(i / 251) + rank)));
    const plain = Buffer.concat(pieces, plainSize);
    const total = sealed.segments.flat().length;
    const parts = sealed.segments.map((seals, part) => Buffer.concat(seals.map((hex, slot) => {
      const rank = part * SEGMENTS_PER_PART + slot;
      const seal = Buffer.from(hex, 'hex');
      const clear = plain.subarray(rank * SEGMENT, (rank + 1) * SEGMENT);
      const bytes = Buffer.concat([seal.subarray(0, 12), createCipheriv('aes-256-gcm', dek, seal.subarray(0, 12)).update(clear), seal.subarray(12)]);
      const last = rank === total - 1;
      expect(open(dek, bytes.toString('base64url'), `seg:${rank}:${last ? 1 : 0}:v1`).equals(clear)).toBe(true);
      expect(() => open(dek, bytes.toString('base64url'), `seg:${rank}:${last ? 0 : 1}:v1`)).toThrow();
      return bytes;
    })));
    expect(parts.map((part) => createHash('sha256').update(part).digest('hex'))).toEqual(sealed.partHashes);
  });
});
