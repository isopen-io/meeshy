import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

type Content = {
  readonly plainSize: number;
  readonly plainSha256Hex: string;
  readonly nonceHex: readonly string[];
  readonly parts: readonly { readonly sealedSize: number; readonly sealedSha256Hex: string }[];
};

type Sealed = { readonly dekHex: string; readonly sealed: string };

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));
const vectors: {
  readonly manifest: Sealed;
  readonly singleSegmentPart: Sealed;
  readonly emptyPart: Sealed;
  readonly multiSegmentParts: { readonly dekHex: string; readonly plainPeriod: number; readonly contents: readonly Content[] };
} = JSON.parse(readFileSync(path('../fixtures/kernel-crypto.vectors.json'), 'utf8'));

const { dekHex, plainPeriod, contents } = vectors.multiSegmentParts;
const SEGMENT = 1_048_576;
const SEALED_SEGMENT = SEGMENT + 28;
const SEGMENTS_PER_PART = 7;
const dek = Buffer.from(dekHex, 'hex');
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const aad = (index: number, count: number): Buffer => Buffer.from(`seg:${index}:${index === count - 1 ? 1 : 0}:v1`);

const plainOf = ({ plainSize }: Content): Buffer => Buffer.from(Uint8Array.from({ length: plainSize }, (_, i) => i % plainPeriod));

const sealedSegments = (content: Content): readonly Buffer[] => {
  const plain = plainOf(content);
  return content.nonceHex.map((nonceHex, i) => {
    const nonce = Buffer.from(nonceHex, 'hex');
    const cipher = createCipheriv('aes-256-gcm', dek, nonce);
    cipher.setAAD(aad(i, content.nonceHex.length));
    return Buffer.concat([nonce, cipher.update(plain.subarray(i * SEGMENT, (i + 1) * SEGMENT)), cipher.final(), cipher.getAuthTag()]);
  });
};

const open = (sealed: Buffer): Buffer => {
  const count = Math.ceil(sealed.length / SEALED_SEGMENT);
  return Buffer.concat(Array.from({ length: count }, (_, i) => {
    const segment = sealed.subarray(i * SEALED_SEGMENT, (i + 1) * SEALED_SEGMENT);
    const decipher = createDecipheriv('aes-256-gcm', dek, segment.subarray(0, 12), { authTagLength: 16 });
    decipher.setAAD(aad(i, count));
    decipher.setAuthTag(segment.subarray(-16));
    return Buffer.concat([decipher.update(segment.subarray(12, -16)), decipher.final()]);
  }));
};

/** Le contrat que Swift, Kotlin et le web rejouent sur leur propre chiffrement (#23871). */
describe('kernel-crypto.vectors.json — un contenu de plusieurs segments', () => {
  it('le fichier est celui que le générateur écrit', () => {
    expect(() => execFileSync('node', [path('../scripts/generate-kernel-crypto-vectors.mjs'), '--check'], { stdio: 'pipe' })).not.toThrow();
  });

  it('couvre un reste après un, deux et sept segments pleins, et une part pleine sans reste', () => {
    expect(contents.map(({ plainSize, nonceHex, parts }) => [Math.floor(plainSize / SEGMENT), plainSize % SEGMENT, nonceHex.length, parts.length])).toEqual([
      [1, 5, 2, 1],
      [7, 5, 8, 2],
      [2, 5, 3, 1],
      [7, 0, 7, 1],
    ]);
  });

  it('ne réemploie aucun nonce sous la clé que tous les contenus partagent', () => {
    const sealed = [vectors.manifest, vectors.singleSegmentPart, vectors.emptyPart];
    expect(new Set([dekHex, ...sealed.map((vector) => vector.dekHex)]).size).toBe(1);
    const nonces = [...contents.flatMap(({ nonceHex }) => nonceHex), ...sealed.map((vector) => Buffer.from(vector.sealed, 'base64url').subarray(0, 12).toString('hex'))];
    expect(new Set(nonces).size).toBe(nonces.length);
  });

  it('un contenu vide est un seul segment, le dernier, qui ne porte aucun octet', () => {
    const sealed = Buffer.from(vectors.emptyPart.sealed, 'base64url');
    expect(sealed.length).toBe(28);
    expect(open(sealed).length).toBe(0);
    expect(() => open(sealed.subarray(0, -1))).toThrow();
  });

  it.each(contents)('$plainSize octets se recomposent à l’octet près et s’ouvrent', (content) => {
    const segments = sealedSegments(content);
    const parts = content.parts.map((_, i) => Buffer.concat(segments.slice(i * SEGMENTS_PER_PART, (i + 1) * SEGMENTS_PER_PART)));
    expect(parts.map((part) => ({ sealedSize: part.length, sealedSha256Hex: sha256(part) }))).toEqual(content.parts);
    const opened = open(Buffer.concat(parts));
    expect(opened.length).toBe(content.plainSize);
    expect(sha256(opened)).toBe(content.plainSha256Hex);
  });

  it.each(contents)('$plainSize octets, tronqués ou permutés, ne s’ouvrent pas', (content) => {
    const [first, second, ...rest] = sealedSegments(content);
    if (!first || !second) throw new Error('au moins deux segments');
    const whole = Buffer.concat([first, second, ...rest]);
    expect(() => open(whole.subarray(0, -1))).toThrow();
    expect(() => open(Buffer.concat([first, second, ...rest].slice(0, -1)))).toThrow();
    expect(() => open(Buffer.concat([second, first, ...rest]))).toThrow();
  });
});
