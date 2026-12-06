/**
 * Les plafonds d'envoi ont UNE source (`UPLOAD_SIZE_CEILINGS`, #11266) et un
 * miroir Swift qui refuse un fichier trop lourd dès l'ajout (#22103) :
 * `AttachmentSizeCeiling` (`packages/MeeshySDK/Sources/MeeshySDK/Models/`).
 * Swift ne peut pas importer ce module ; ce témoin lit le miroir là où il
 * DÉCLARE ses plafonds et rougit dès qu'une seule famille diverge — et dès
 * que le CLASSEMENT diverge : la passerelle range un type MIME par
 * appartenance aux listes fermées d'`ACCEPTED_MIME_TYPES` (un TIFF est un
 * document à 500 Mo, pas une image à 100 Mo), et le miroir doit lire les
 * mêmes listes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { ACCEPTED_MIME_TYPES, UPLOAD_LIMITS } from '../types/attachment.js';
import { UPLOAD_SIZE_CEILINGS, type UploadSizeFamily } from '../types/upload-limits.js';

const SWIFT_MIRROR = join(
  __dirname,
  '../../MeeshySDK/Sources/MeeshySDK/Models/AttachmentSizeCeiling.swift',
);

const MIB = 1024 * 1024;

function swiftCeilings(): Record<string, number> {
  const source = readFileSync(SWIFT_MIRROR, 'utf8');
  const declarations = [...source.matchAll(/case \.(\w+):\s*return (\d+) \* mebibyte/g)];
  return Object.fromEntries(declarations.map(([, family, mebibytes]) => [family, Number(mebibytes) * MIB]));
}

function swiftMimeList(family: 'image' | 'audio' | 'video'): string[] {
  const source = readFileSync(SWIFT_MIRROR, 'utf8');
  const declaration = new RegExp(`static let ${family}MimeTypes: Set<String> = \\[([^\\]]*)\\]`).exec(source);
  if (!declaration) throw new Error(`AttachmentSizeCeiling.swift ne déclare plus ${family}MimeTypes`);
  return [...declaration[1].matchAll(/"([^"]+)"/g)].map(([, mime]) => mime).sort();
}

describe('AttachmentSizeCeiling (Swift) classifies like getAttachmentType', () => {
  it.each([
    ['image', ACCEPTED_MIME_TYPES.IMAGE],
    ['audio', ACCEPTED_MIME_TYPES.AUDIO],
    ['video', ACCEPTED_MIME_TYPES.VIDEO],
  ] as const)('declares the accepted %s MIME types', (family, accepted) => {
    expect(swiftMimeList(family)).toEqual([...accepted].sort());
  });

  it('reads the family from the closed lists, never from the MIME prefix', () => {
    const source = readFileSync(SWIFT_MIRROR, 'utf8');
    expect(source).not.toMatch(/split\(separator: "\/"/);
  });
});

describe('AttachmentSizeCeiling (Swift) mirrors UPLOAD_SIZE_CEILINGS', () => {
  const mirror = swiftCeilings();

  it('declares exactly the shared families', () => {
    expect(Object.keys(mirror).sort()).toEqual(Object.keys(UPLOAD_SIZE_CEILINGS).sort());
  });

  it.each(Object.keys(UPLOAD_SIZE_CEILINGS) as UploadSizeFamily[])('declares the %s ceiling', (family) => {
    expect(mirror[family]).toBe(UPLOAD_SIZE_CEILINGS[family]);
  });

  it('agrees with the UPLOAD_LIMITS projection', () => {
    expect(mirror.image).toBe(UPLOAD_LIMITS.IMAGE);
    expect(mirror.audio).toBe(UPLOAD_LIMITS.AUDIO);
    expect(mirror.video).toBe(UPLOAD_LIMITS.VIDEO);
    expect(mirror.document).toBe(UPLOAD_LIMITS.DOCUMENT);
    expect(mirror.document).toBe(UPLOAD_LIMITS.TEXT);
    expect(mirror.document).toBe(UPLOAD_LIMITS.CODE);
  });
});
