import { createDecipheriv } from 'node:crypto';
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

const open = (key: Buffer, sealed: string, aad: string): Buffer => {
  const bytes = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]);
};

/** Écrits par les clients eux-mêmes (`KernelKeptCrossClientTests.swift`, `KernelKeptCrossClientTest.kt`), jamais à la main. */
describe('un message gardé scellé par un client s’ouvre selon le contrat partagé (#26055)', () => {
  it.each(['swift', 'kotlin'])('%s', (client) => {
    const sealed: Sealed = JSON.parse(readFileSync(new URL(`../fixtures/kernel-kept-sealed/${client}.json`, import.meta.url), 'utf8'));
    const folderKey = open(Buffer.from(sealed.masterKeyHex, 'hex'), sealed.wrappedFolderKey, 'ck:KEPT:v1');
    const dek = open(folderKey, sealed.wrappedDek, `dek:${sealed.clientItemId}:v1`);
    const reading = readKernelKept(open(dek, sealed.encryptedManifest, 'manifest:v1').toString('utf8'), sealed.partCount);
    if (reading.state !== 'ok') throw new Error(reading.state);

    const content = open(dek, sealed.parts[0]!, 'seg:0:1:v1');
    expect(content.length).toBe(reading.plainSize);
    expect(reading.body.text?.content).toBe(sealed.text);
    expect(reading.body.pieces.map(({ offset, size }) => content.subarray(offset, offset + size).toString('base64url'))).toEqual(sealed.pieces);
  });
});
