import { execFileSync } from 'node:child_process';
import { createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  KERNEL_CATEGORIES,
  KERNEL_FOLDERS,
  KERNEL_KEPT_FOLDER,
  KERNEL_LIMITS,
  isKernelCategory,
  isKernelFolder,
  kernelPartCount,
  paddedKeptContentSize,
  paddedKeptManifestSize,
  readKernelKept,
} from '../types/kernel-kept';

type Vectors = {
  readonly limits: Readonly<Record<string, number>>;
  readonly read: readonly { readonly label: string; readonly json: string; readonly partCount: number; readonly expected: string; readonly body?: unknown }[];
  readonly paddedContent: readonly { readonly contentBytes: number; readonly plainSize: number | null }[];
  readonly partCounts: readonly { readonly plainSize: number; readonly partCount: number }[];
  readonly paddedManifest: readonly { readonly jsonBytes: number; readonly paddedBytes: number | null }[];
  readonly sealed: {
    readonly masterKeyHex: string;
    readonly folderKeyHex: string;
    readonly dekHex: string;
    readonly wrappedFolderKey: { readonly aad: string; readonly sealed: string };
    readonly wrappedItemKey: { readonly aad: string; readonly sealed: string };
    readonly manifest: { readonly aad: string; readonly jsonBytes: number; readonly sealed: string };
    readonly content: { readonly aad: string; readonly plainSize: number; readonly sealed: string; readonly alteredByteIndex: number };
  };
  readonly composition: { readonly piecesHex: readonly string[]; readonly plainSize: number; readonly sha256Hex: string };
};

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const vectors: Vectors = JSON.parse(readFileSync(path('../fixtures/kernel-kept.vectors.json'), 'utf8'));

const open = (keyHex: string, sealed: Buffer, aad: string): Buffer => {
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), sealed.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]);
};
const bytes = (sealed: string) => Buffer.from(sealed, 'base64url');

describe('un élément gardé du Kernel se lit pareil partout (#26055)', () => {
  it('le fichier de vecteurs est celui que rend son générateur', () => {
    expect(() => execFileSync('node', [path('../scripts/generate-kernel-kept-vectors.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
  });

  it.each(vectors.read.map((vector) => [vector.label, vector] as const))('%s', (_label, vector) => {
    const reading = readKernelKept(vector.json, vector.partCount);

    expect(reading.state).toBe(vector.expected);
    if (reading.state === 'ok') expect(reading.body).toEqual(vector.body);
  });

  it.each(vectors.paddedContent)('un contenu de $contentBytes octets se bourre à $plainSize', ({ contentBytes, plainSize }) => {
    expect(paddedKeptContentSize(contentBytes)).toBe(plainSize);
  });

  it.each(vectors.partCounts)('$plainSize octets font $partCount part(s)', ({ plainSize, partCount }) => {
    expect(kernelPartCount(plainSize)).toBe(partCount);
  });

  it.each(vectors.paddedManifest)('un manifeste de $jsonBytes octets se bourre à $paddedBytes', ({ jsonBytes, paddedBytes }) => {
    expect(paddedKeptManifestSize(jsonBytes)).toBe(paddedBytes);
  });

  it('les bornes publiées sont celles des vecteurs', () => {
    expect(KERNEL_LIMITS).toEqual(vectors.limits);
  });
});

describe('le scellé suit la hiérarchie de clés existante', () => {
  const { sealed } = vectors;

  it('le code ouvre le dossier, le dossier ouvre l’élément, l’élément ouvre son corps', () => {
    expect(open(sealed.masterKeyHex, bytes(sealed.wrappedFolderKey.sealed), sealed.wrappedFolderKey.aad).toString('hex')).toBe(sealed.folderKeyHex);
    expect(open(sealed.folderKeyHex, bytes(sealed.wrappedItemKey.sealed), sealed.wrappedItemKey.aad).toString('hex')).toBe(sealed.dekHex);
    const json = open(sealed.dekHex, bytes(sealed.manifest.sealed), sealed.manifest.aad);
    expect(json.length).toBe(sealed.manifest.jsonBytes);
    expect(readKernelKept(json.toString('utf8'), 1).state).toBe('ok');
  });

  it('une clé de dossier scellée pour KEPT ne s’ouvre pas sous le nom d’une catégorie', () => {
    expect(() => open(sealed.masterKeyHex, bytes(sealed.wrappedFolderKey.sealed), 'ck:IMAGE:v1')).toThrow();
  });

  it('une part altérée d’un seul octet ne s’ouvre pas', () => {
    const part = bytes(sealed.content.sealed);
    expect(open(sealed.dekHex, part, sealed.content.aad)).toEqual(Buffer.alloc(sealed.content.plainSize));
    part[sealed.content.alteredByteIndex]! ^= 1;
    expect(() => open(sealed.dekHex, part, sealed.content.aad)).toThrow();
  });

  it('les pièces se suivent, puis des zéros jusqu’au palier', () => {
    const { piecesHex, plainSize, sha256Hex } = vectors.composition;
    const content = Buffer.alloc(plainSize);
    Buffer.concat(piecesHex.map((piece) => Buffer.from(piece, 'hex'))).copy(content);
    expect(createHash('sha256').update(content).digest('hex')).toBe(sha256Hex);
  });
});

describe('les dossiers du Kernel', () => {
  it('KEPT est un dossier, jamais une catégorie : les clients livrés ne connaissent que quatre valeurs', () => {
    expect(KERNEL_CATEGORIES).toEqual(['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO']);
    expect(KERNEL_FOLDERS).toEqual(['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO', 'KEPT', 'KEPT_MESSAGE', 'KEPT_POST', 'KEPT_COMMUNITY']);
    expect(KERNEL_FOLDERS.filter(isKernelCategory)).toEqual([...KERNEL_CATEGORIES]);
    expect(isKernelFolder(KERNEL_KEPT_FOLDER)).toBe(true);
    expect(isKernelCategory(KERNEL_KEPT_FOLDER)).toBe(false);
    expect(isKernelFolder('toString')).toBe(false);
  });
});
