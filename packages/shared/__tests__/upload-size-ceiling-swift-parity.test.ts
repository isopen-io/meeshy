/**
 * Les plafonds d'envoi ont UNE source (`UPLOAD_SIZE_CEILINGS`, #11266) et un
 * miroir Swift qui refuse un fichier trop lourd dès l'ajout (#22103) :
 * `AttachmentSizeCeiling` (`packages/MeeshySDK/Sources/MeeshySDK/Models/`).
 * Swift ne peut pas importer ce module ; ce témoin lit le miroir là où il
 * DÉCLARE ses plafonds et rougit dès qu'une seule famille diverge.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { UPLOAD_LIMITS } from '../types/attachment.js';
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
