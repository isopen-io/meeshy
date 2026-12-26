import { writeFileSync } from 'node:fs';

import { describe, expect, test } from 'bun:test';
import { readKernelKept, type KernelKeptMessageBody } from '@meeshy/shared/types/kernel-kept';

import kotlin4 from '../../../../../packages/shared/fixtures/kernel-kept-sealed/kotlin-4kib.json';
import kotlinTwoParts from '../../../../../packages/shared/fixtures/kernel-kept-sealed/kotlin-two-parts.json';
import kotlin from '../../../../../packages/shared/fixtures/kernel-kept-sealed/kotlin.json';
import swift4 from '../../../../../packages/shared/fixtures/kernel-kept-sealed/swift-4kib.json';
import swiftTwoParts from '../../../../../packages/shared/fixtures/kernel-kept-sealed/swift-two-parts.json';
import swift from '../../../../../packages/shared/fixtures/kernel-kept-sealed/swift.json';
import webTwoParts from '../../../../../packages/shared/fixtures/kernel-kept-sealed/web-two-parts.json';
import web from '../../../../../packages/shared/fixtures/kernel-kept-sealed/web.json';

import type { Message } from '@/lib/api/types';

import { bytesOf, concatBytes, decodeBase64Url, encodeBase64Url, utf8, type Bytes } from './bytes';
import { openManifestText, openPart, partCount, randomKey, sealManifest, sealPart, unwrapCategoryKey, unwrapItemKey, wrapCategoryKey, wrapItemKey } from './kernel-crypto';
import { manifestOf } from './kernel-incoming';
import { prepareKept, type KeptFile } from './kernel-kept-prepare';

type Envelope = { readonly masterKeyHex: string; readonly wrappedFolderKey: string; readonly clientItemId: string; readonly wrappedDek: string; readonly encryptedManifest: string; readonly partCount: number };
type Sealed = Envelope & { readonly parts: readonly string[]; readonly text: string; readonly pieces: readonly string[] };
type TwoParts = Envelope & { readonly pieceSizes: readonly number[]; readonly segments: readonly (readonly string[])[]; readonly partHashes: readonly string[] };

const TEXT = 'Rendez-vous à 8 h / « demain » 👋🏽 — العربية';
const PREVIEW = bytesOf([0xfb, 0xff, 0xfe]);
const FILES = [
  { name: 'été/photo.jpg', bytes: Uint8Array.from({ length: 1_000 }, (_, i) => i * 7) },
  { name: 'voix.m4a', bytes: utf8('voix') },
];
const SEGMENT = 1024 * 1024;
const SEALED_SEGMENT = SEGMENT + 28;
const PIECE_SIZES = [7 * SEGMENT - 3, 10, 5];

const hexOf = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const fromHex = (text: string): Bytes => bytesOf((text.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16)));
const sha256 = async (bytes: Bytes): Promise<string> => hexOf(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
const pieceBytes = (size: number, rank: number): Uint8Array => Uint8Array.from({ length: size }, (_, i) => i * 31 + Math.floor(i / 251) + rank);

/** Un message que CE client fige et scelle par le chemin qui sert. */
async function seal(files: readonly { readonly name: string; readonly bytes: Uint8Array; readonly preview?: Bytes }[]) {
  const attachments = files.map(({ name }, index) => ({ id: `a-${index}`, originalName: name, fileName: name, mimeType: 'application/octet-stream', fileUrl: '', fileSize: 1 }));
  const message = {
    id: '64f0c0ffee0000000000a001', conversationId: '64f0c0ffee0000000000c001', content: TEXT, originalLanguage: 'fr', messageType: 'file', isEdited: false, translations: [], attachments,
    createdAt: new Date('2026-12-20T08:30:00.000Z'),
  } as unknown as Message;
  const read = async ({ id }: { readonly id: string }): Promise<KeptFile> => {
    const { bytes, preview } = files[Number(id.slice(2))]!;
    return { blob: new Blob([bytesOf(bytes)]), ...(preview === undefined ? {} : { thumbnail: preview }) };
  };
  const incoming = await prepareKept({ message, authorName: 'Awa', conversationTitle: 'Famille', conversationType: 'group', wasE2EE: false, languages: [], keptAtMs: Date.parse('2026-12-23T10:00:00.000Z'), recheck: () => null }, { file: read, portrait: async () => undefined }, new AbortController().signal);
  if (typeof incoming === 'string') throw new Error(incoming);
  const [masterKey, folderKey, dek] = [randomKey(), randomKey(), incoming.itemKey()!];
  const count = partCount(incoming.source.size);
  const parts = await Promise.all(Array.from({ length: count }, (_, index) => sealPart(incoming.source, index, dek)));
  const envelope: Envelope = {
    masterKeyHex: hexOf(masterKey),
    wrappedFolderKey: await wrapCategoryKey(folderKey, masterKey, 'KEPT'),
    clientItemId: incoming.clientItemId,
    wrappedDek: await wrapItemKey(dek, folderKey, incoming.clientItemId),
    encryptedManifest: await sealManifest(manifestOf(incoming, 0), dek),
    partCount: count,
  };
  return { envelope, parts };
}

const sealSample = async (): Promise<Sealed> => {
  const { envelope, parts } = await seal(FILES.map((file, index) => (index === 0 ? { ...file, preview: PREVIEW } : file)));
  return { ...envelope, parts: parts.map(encodeBase64Url), text: TEXT, pieces: FILES.map(({ bytes }) => encodeBase64Url(bytes)) };
};

/** Le chiffré se recompose : l'échantillon ne garde que l'aléa et l'étiquette de chaque segment, et l'empreinte de chaque part. */
const sealTwoParts = async (): Promise<TwoParts> => {
  const { envelope, parts } = await seal(PIECE_SIZES.map((size, rank) => ({ name: `${rank}.bin`, bytes: pieceBytes(size, rank) })));
  const segments = parts.map((part) =>
    Array.from({ length: Math.ceil(part.length / SEALED_SEGMENT) }, (_, slot) => {
      const segment = part.subarray(slot * SEALED_SEGMENT, (slot + 1) * SEALED_SEGMENT);
      return hexOf(segment.subarray(0, 12)) + hexOf(segment.subarray(-16));
    }),
  );
  return { ...envelope, pieceSizes: PIECE_SIZES, segments, partHashes: await Promise.all(parts.map(sha256)) };
};

async function opened(sealed: Envelope): Promise<{ readonly dek: Bytes; readonly plainSize: number; readonly body: KernelKeptMessageBody }> {
  const folderKey = await unwrapCategoryKey(sealed.wrappedFolderKey, fromHex(sealed.masterKeyHex), 'KEPT');
  const dek = await unwrapItemKey(sealed.wrappedDek, folderKey, sealed.clientItemId);
  const reading = readKernelKept(await openManifestText(sealed.encryptedManifest, dek), sealed.partCount);
  if (reading.state !== 'ok' || reading.kind !== 'message') throw new Error(reading.state);
  return { dek, plainSize: reading.plainSize, body: reading.body };
}

async function expectOpens(sealed: Sealed): Promise<void> {
  const { dek, plainSize, body } = await opened(sealed);
  const plain = concatBytes(...(await Promise.all(sealed.parts.map((part, rank) => openPart(decodeBase64Url(part)!, rank, plainSize, dek)))));
  expect(plain).toHaveLength(plainSize);
  expect(body.text?.content).toBe(TEXT);
  expect(body.pieces.map(({ offset, size }) => encodeBase64Url(plain.subarray(offset, offset + size)))).toEqual([...sealed.pieces]);
  expect([body.pieces[0]?.name, body.pieces[0]?.preview]).toEqual(['été/photo.jpg', '+//+']);
}

async function recomposed(plain: Bytes, seal: Bytes, dek: Bytes): Promise<Bytes> {
  const nonce = bytesOf(seal.subarray(0, 12));
  const key = await crypto.subtle.importKey('raw', dek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  return concatBytes(nonce, cipher.subarray(0, plain.length), seal.subarray(12));
}

async function expectTwoPartsOpen(sealed: TwoParts): Promise<void> {
  const { dek, plainSize, body } = await opened(sealed);
  expect(body.pieces.map(({ size }) => size)).toEqual([...sealed.pieceSizes]);
  const plain = bytesOf(new Uint8Array(plainSize));
  sealed.pieceSizes.forEach((size, rank) => plain.set(pieceBytes(size, rank), body.pieces[rank]!.offset));
  for (const [rank, seals] of sealed.segments.entries()) {
    const start = rank * 7 * SEGMENT;
    const clear = plain.subarray(start, start + 7 * SEGMENT);
    const part = concatBytes(...(await Promise.all(seals.map((seal, slot) => recomposed(bytesOf(clear.subarray(slot * SEGMENT, (slot + 1) * SEGMENT)), fromHex(seal), dek)))));
    expect(await sha256(part)).toBe(sealed.partHashes[rank]!);
    expect(await sha256(await openPart(part, rank, plainSize, dek))).toBe(await sha256(bytesOf(clear)));
  }
}

/** `KERNEL_KEPT_SEALED_OUT=<dossier>` : ce test y écrit ce que le web scelle lui-même, comme ceux des apps. */
const writeSamples = async (folder: string): Promise<void> => {
  writeFileSync(`${folder}/web.json`, `${JSON.stringify(await sealSample(), null, 2)}\n`);
  writeFileSync(`${folder}/web-two-parts.json`, `${JSON.stringify(await sealTwoParts(), null, 2)}\n`);
};

describe('un message gardé s’ouvre sur tous les appareils, quel que soit celui qui l’a scellé (#26055)', () => {
  const out = process.env.KERNEL_KEPT_SEALED_OUT;
  if (out !== undefined) test('écrit les échantillons du web', () => writeSamples(out));

  for (const [client, sealed] of [
    ['iOS', swift],
    ['Android', kotlin],
    ['web', web],
    ['iOS, premier palier de manifeste', swift4],
    ['Android, premier palier de manifeste', kotlin4],
  ] as readonly (readonly [string, Sealed])[]) test(`scellé par ${client}`, () => expectOpens(sealed));

  for (const [client, sealed] of [
    ['iOS', swiftTwoParts],
    ['Android', kotlinTwoParts],
    ['web', webTwoParts],
  ] as readonly (readonly [string, TwoParts])[]) test(`scellé par ${client}, en deux parts`, () => expectTwoPartsOpen(sealed));

  test('ce que le web scelle maintenant', async () => expectOpens(await sealSample()));
});
