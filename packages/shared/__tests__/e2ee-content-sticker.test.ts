/**
 * LE STICKER SCELLÉ (#23431, chantier #23141) — dans une conversation `e2ee`, la
 * référence d'un sticker voyage DANS le contenu chiffré (`sticker`), avec
 * l'empreinte du manifeste cité (`stickerRevision`, pack seulement) qui ancre la
 * vérification du destinataire contre un serveur compromis.
 *
 * Les vecteurs `fixtures/e2ee-content/sticker.vectors.json` sont écrits à la main
 * (`scripts/generate-e2ee-sticker-vectors.mjs`) ; `content.vectors.json` reste
 * identique à l'octet.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  E2EE_STICKER_REVISION_PATTERN,
  E2EE_SEALABLE_STICKER_KINDS,
  e2eeContentV1Schema,
  encodeE2EEContent,
  openE2EEPlaintext,
  readE2EEContent,
  type E2EEContentV1,
  type E2EEEnvelopeOrigin,
} from '../types/e2ee-content.js';
import { readStickerRef } from '../types/sticker-ref.js';

type StickerCase = {
  readonly name: string;
  readonly object: E2EEContentV1;
  readonly canonicalJson: string;
  readonly canonicalBase64: string;
  readonly envelope: E2EEEnvelopeOrigin;
  readonly padded: { readonly recipients: number; readonly length: number; readonly base64: string };
  readonly legacyExpected: Record<string, unknown>;
};

type StickerReading = {
  readonly name: string;
  readonly plaintextBase64: string;
  readonly envelope: E2EEEnvelopeOrigin;
  readonly verdict: string;
  readonly expected: Record<string, unknown>;
};

type StickerVectors = {
  readonly contract: string;
  readonly revisionPattern: string;
  readonly sealableKinds: readonly string[];
  readonly cases: readonly StickerCase[];
  readonly readings: readonly StickerReading[];
  readonly refusals: readonly { readonly name: string; readonly object: unknown }[];
};

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/e2ee-content/sticker.vectors.json', import.meta.url), 'utf8'),
) as StickerVectors;

const bytesOf = (base64: string): Uint8Array => new Uint8Array(Buffer.from(base64, 'base64'));

describe('le contrat du sticker scellé est celui des vecteurs', () => {
  it('les genres scellables et la forme de l’empreinte sont ceux du fichier', () => {
    expect(vectors.contract).toBe('meeshy-e2ee-content-sticker');
    expect([...E2EE_SEALABLE_STICKER_KINDS]).toEqual(vectors.sealableKinds);
    expect(E2EE_STICKER_REVISION_PATTERN.source).toBe(vectors.revisionPattern);
  });
});

describe('l’encodeur écrit le sticker en JSON canonique, clés triées à toute profondeur', () => {
  it.each(vectors.cases.map((c) => [c.name, c] as const))('%s', (_name, vector) => {
    expect(encodeE2EEContent(vector.object)).toBe(vector.canonicalJson);
  });
});

describe('le destinataire relit le sticker scellé, rempli, sous son enveloppe', () => {
  it.each(vectors.cases.map((c) => [c.name, c] as const))('%s : aller-retour identique', (_name, vector) => {
    expect(openE2EEPlaintext(bytesOf(vector.padded.base64), vector.envelope)).toEqual({ payload: 'message', verdict: 'admitted', content: vector.object });
  });

  it.each(vectors.cases.map((c) => [c.name, c] as const))(
    '%s : un lecteur ANTÉRIEUR (le schéma v1 seul, qui ignore toute clé inconnue) admet le contenu sans le sticker',
    (_name, vector) => {
      const older = e2eeContentV1Schema.safeParse(JSON.parse(vector.canonicalJson));
      expect(older.success && older.data).toEqual(vector.legacyExpected);
    },
  );

  it('les clés du sticker trient pareil par point de code et sous .sortedKeys de Swift (sans casse, numérique)', () => {
    const keys = [
      ...Object.keys(e2eeContentV1Schema.shape),
      'sticker',
      'stickerRevision',
      ...vectors.cases.flatMap((c) => Object.keys(c.object.sticker ?? {})),
      ...vectors.cases.flatMap((c) => Object.keys((c.object.sticker as { readonly slots?: object } | undefined)?.slots ?? {})),
    ];
    const unique = [...new Set(keys)];
    const swiftOrder = [...unique].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true }));
    expect([...unique].sort()).toEqual(swiftOrder);
  });
});

describe('la lecture est TOLÉRANTE : un sticker illisible tombe, le message reste', () => {
  it.each(vectors.readings.map((r) => [r.name, r] as const))('%s', (_name, reading) => {
    expect(openE2EEPlaintext(bytesOf(reading.plaintextBase64), reading.envelope)).toEqual({
      payload: 'message',
      verdict: reading.verdict,
      content: reading.expected,
    });
  });

  it('la profondeur d’un contenu à sticker (3) reste sous la borne du contrat', () => {
    const [first] = vectors.cases;
    expect(readE2EEContent(bytesOf(first.padded.base64)).verdict).toBe('read');
  });
});

describe('un sticker qui tombe tombe pour la raison que son cas nomme', () => {
  it('la référence `user` des vecteurs est une référence valide : elle tombe pour son GENRE, pas pour sa forme', () => {
    const refusal = vectors.refusals.find((r) => r.name === 'user-kind');
    const sticker = (refusal?.object as { readonly sticker?: unknown } | undefined)?.sticker;
    expect(readStickerRef(sticker)).toMatchObject({ kind: 'user' });
  });
});

describe('l’encodeur refuse ce qu’un lecteur ferait tomber', () => {
  it('une forme équivalente (`slots: {}`, `lang: null`) s’écrit comme son absence, au lieu de faire lever', () => {
    const [, plain] = vectors.cases;
    const equivalent = { ...plain.object, sticker: { ...plain.object.sticker, slots: {}, lang: null } } as unknown as E2EEContentV1;
    expect(encodeE2EEContent(equivalent)).toBe(plain.canonicalJson);
  });


  it.each(vectors.refusals.map((r) => [r.name, r] as const))('%s', (_name, refusal) => {
    expect(() => encodeE2EEContent(refusal.object as E2EEContentV1)).toThrow();
  });
});
