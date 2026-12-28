/**
 * Les pièces jointes (#10789) et le lieu fixe (#12526) scellés dans le contenu
 * chiffré : `fixtures/e2ee-content/attachments.vectors.json` et
 * `location.vectors.json`, que les trois clients rejouent.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { effectiveE2EEAttachmentProtection, type E2EEAttachmentProtection, type EffectiveE2EEAttachmentProtection, type ServedAttachmentProtection } from '../types/e2ee-attachment-protection.js';
import { e2eeAttachmentBlobIds, isReadableE2EEAttachmentPointer } from '../types/e2ee-attachment-pointer.js';
import {
  e2eeContentV1Schema,
  e2eeDisplayText,
  encodeE2EEContent,
  openE2EEPlaintext,
  padE2EEPlaintext,
  readE2EEContent,
  type E2EEContentV1,
  type E2EEEnvelopeOrigin,
} from '../types/e2ee-content.js';

type Case = {
  readonly name: string;
  readonly object: E2EEContentV1;
  readonly canonicalJson: string;
  readonly canonicalBase64: string;
  readonly envelope: E2EEEnvelopeOrigin;
  readonly padded: { readonly recipients: number; readonly length: number; readonly base64: string };
  readonly legacyExpected: E2EEContentV1;
};
type Reading = { readonly name: string; readonly plaintextBase64: string; readonly envelope: E2EEEnvelopeOrigin; readonly expected: E2EEContentV1 };
type Refusal = { readonly name: string; readonly object: E2EEContentV1 };
type VectorFile = { readonly contract: string; readonly cases: readonly Case[]; readonly readings: readonly Reading[]; readonly refusals: readonly Refusal[] };

const load = (file: string): VectorFile =>
  JSON.parse(readFileSync(new URL(`../fixtures/e2ee-content/${file}`, import.meta.url), 'utf8')) as VectorFile;
const bytesOf = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, 'base64'));
const opened = (base64: string, envelope: E2EEEnvelopeOrigin): E2EEContentV1 => {
  const opening = openE2EEPlaintext(bytesOf(base64), envelope);
  if (opening.payload !== 'message' || opening.verdict !== 'admitted') throw new Error(`verdict ${opening.verdict}`);
  return opening.content;
};

describe.each(['attachments.vectors.json', 'location.vectors.json'])('%s', (file) => {
  const vectors = load(file);

  it.each(vectors.cases.map((c) => [c.name, c] as const))('%s : s’écrit à l’octet près, se remplit et se relit', (_name, vector) => {
    expect(encodeE2EEContent(vector.object)).toBe(vector.canonicalJson);
    expect(Buffer.from(vector.canonicalJson).toString('base64')).toBe(vector.canonicalBase64);
    expect(Buffer.from(padE2EEPlaintext(vector.canonicalJson, vector.padded.recipients)).toString('base64')).toBe(vector.padded.base64);
    expect(opened(vector.padded.base64, vector.envelope)).toEqual(vector.object);
  });

  it.each(vectors.cases.map((c) => [c.name, c] as const))('%s : un lecteur antérieur l’admet et lit un texte qui dit ce qu’il ne montre pas', (_name, vector) => {
    const legacy = e2eeContentV1Schema.parse(JSON.parse(vector.canonicalJson));
    expect(legacy).toEqual(vector.legacyExpected);
    expect((legacy.text ?? '').trim()).not.toBe('');
    expect(legacy.text).not.toBe(vector.object.caption);
  });

  it.each(vectors.readings.map((r) => [r.name, r] as const))('lecture tolérante : %s', (_name, vector) => {
    expect(opened(vector.plaintextBase64, vector.envelope)).toEqual(vector.expected);
  });

  it.each(vectors.refusals.map((r) => [r.name, r] as const))('refus d’écrire : %s', (_name, vector) => {
    expect(() => encodeE2EEContent(vector.object)).toThrow();
  });
});

describe('le texte affiché', () => {
  const { cases, readings } = load('attachments.vectors.json');
  const named = (name: string) => cases.find((c) => c.name === name)!;

  it('est la légende de l’auteur quand les pièces se lisent, jamais le repli', () => {
    expect(e2eeDisplayText(named('video-with-poster-and-caption').object)).toBe('La mer');
    expect(e2eeDisplayText(named('file-without-caption').object)).toBeUndefined();
  });

  it('est le repli quand les pièces n’ont pas pu se lire', () => {
    const dropped = readings.find((r) => r.name === 'malformed-pointer-drops-them-all')!;
    expect(e2eeDisplayText(opened(dropped.plaintextBase64, dropped.envelope))).toBe(dropped.expected.text);
  });
});

describe('un pointeur est-il lisible par cette version ?', () => {
  const { cases } = load('attachments.vectors.json');
  const [video] = cases.find((c) => c.name === 'video-with-poster-and-caption')!.object.attachments!;

  it('oui pour client-v1, et il rattache la pièce puis son affiche', () => {
    expect(isReadableE2EEAttachmentPointer(video!)).toBe(true);
    expect(e2eeAttachmentBlobIds(video!)).toEqual([video!.id, video!.thumbnail!.id]);
  });

  it.each([
    ['un format inconnu', { scheme: 'client-v9' }],
    ['un identifiant qui n’en est pas un', { id: '../users/me' }],
    ['une taille négative', { size: -1 }],
    ['une taille au-delà du plafond', { size: 4 * 1024 ** 3 + 1 }],
  ])('non pour %s', (_label, change) => {
    expect(isReadableE2EEAttachmentPointer({ ...video!, ...change })).toBe(false);
  });
});

it('le contenu reste en version 1 : aucun appareil déjà publié ne perd le message (#13048)', () => {
  const { cases } = load('attachments.vectors.json');
  expect(cases.every((c) => readE2EEContent(c.canonicalJson).verdict === 'read' && c.object.v === 1)).toBe(true);
});

describe('la protection d’une pièce est l’union du scellé et de la ligne servie (#26446)', () => {
  type Union = { readonly name: string; readonly sealed: E2EEAttachmentProtection | null; readonly served: ServedAttachmentProtection; readonly expected: EffectiveE2EEAttachmentProtection };
  const { unions } = JSON.parse(readFileSync(new URL('../fixtures/e2ee-content/attachment-protection.vectors.json', import.meta.url), 'utf8')) as { readonly unions: readonly Union[] };

  it.each(unions.map((u) => [u.name, u] as const))('%s', (_name, { sealed, served, expected }) => {
    expect(effectiveE2EEAttachmentProtection(sealed ?? undefined, served)).toEqual(expected);
  });

  it('au-delà du plafond, un nombre servi s’y ramène', () => {
    const served = { isViewOnce: true, maxViewOnceCount: 0x80000000 };
    expect(effectiveE2EEAttachmentProtection(undefined, served).maxViewOnceCount).toBe(0x7fffffff);
  });

  it('un message antérieur garde ses pièces, et leur protection est inconnue', () => {
    const { cases } = load('attachments.vectors.json');
    const [piece] = cases.find((c) => c.name === 'file-without-caption')!.object.attachments!;
    expect(isReadableE2EEAttachmentPointer(piece!)).toBe(true);
    expect(effectiveE2EEAttachmentProtection(piece!.protection, {}).known).toBe(false);
  });
});
