import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { StickerCatalogueCore, StickerCatalogueLanguage, StickerCatalogueLanguageDoc } from '../types/sticker-catalogue';
import {
  buildStickerSearchIndex,
  normalizeStickerText,
  searchStickers,
  stickerSemanticsIn,
  suggestStickers,
  type StickerMatch,
  type StickerSemanticsView,
} from '../utils/sticker-search';

type Query = { readonly limit?: number; readonly perCategory?: number; readonly packs?: readonly string[] };
type Served = { readonly id: string; readonly score: number; readonly reasons: readonly string[]; readonly matched: string };
type QueryVector<Field extends 'message' | 'query'> = {
  readonly _label: string;
  readonly input: { readonly languages: readonly StickerCatalogueLanguage[]; readonly options?: Query } & Readonly<Record<Field, string>>;
  readonly expected: readonly Served[];
};

type VectorFile = {
  readonly catalogue: { readonly core: StickerCatalogueCore; readonly docs: Readonly<Record<string, StickerCatalogueLanguageDoc>> };
  readonly normalize: readonly { readonly _label: string; readonly input: string; readonly expected: string }[];
  readonly suggest: readonly QueryVector<'message'>[];
  readonly search: readonly QueryVector<'query'>[];
  readonly semantics: readonly {
    readonly _label: string;
    readonly input: { readonly languages: readonly StickerCatalogueLanguage[]; readonly id: string; readonly language: StickerCatalogueLanguage };
    readonly expected: StickerSemanticsView | null;
  }[];
};

const PACKAGE = join(__dirname, '..');
const VECTORS = JSON.parse(readFileSync(join(PACKAGE, 'fixtures', 'sticker-search', 'sticker-search.vectors.json'), 'utf8')) as VectorFile;

const indexFor = (languages: readonly StickerCatalogueLanguage[]) =>
  buildStickerSearchIndex(
    VECTORS.catalogue.core,
    languages.flatMap((lang) => (VECTORS.catalogue.docs[lang] === undefined ? [] : [VECTORS.catalogue.docs[lang]])),
  );

const optionsOf = (options: Query | undefined) =>
  options === undefined ? {} : { ...options, ...(options.packs === undefined ? {} : { packs: new Set(options.packs) }) };

const served = (matches: readonly StickerMatch[]): readonly Served[] =>
  matches.map((match) => ({ id: match.entry.id, score: match.score, reasons: match.reasons, matched: match.matched }));

describe('les vecteurs partagés (fixtures/sticker-search), que Swift rejoue', () => {
  it('existent, et couvrent la normalisation, la suggestion, la recherche et la fiche, dans plusieurs langues', () => {
    expect(VECTORS.catalogue.core.stickers.length).toBeGreaterThanOrEqual(100);
    expect(VECTORS.normalize.length).toBeGreaterThanOrEqual(20);
    expect(VECTORS.suggest.filter((vector) => vector.expected.length > 0).length).toBeGreaterThanOrEqual(15);
    expect(VECTORS.search.filter((vector) => vector.expected.length > 0).length).toBeGreaterThanOrEqual(15);
    expect(VECTORS.semantics.some((vector) => vector.expected === null)).toBe(true);
    const languages = new Set([...VECTORS.suggest, ...VECTORS.search].flatMap((vector) => vector.input.languages));
    expect(languages).toEqual(new Set(['fr', 'en', 'es', 'de', 'ar']));
  });

  it('gardent des cas où l’ordre de lecture de l’index décide du mot retenu', () => {
    const exact = VECTORS.search.find((vector) => vector._label === 'une expression exacte');
    expect(exact?.expected[0]?.matched).not.toBe(exact?.input.query);
  });

  it.each(VECTORS.normalize.map((vector) => [vector._label, vector] as const))('normalise : %s', (_label, vector) => {
    expect(normalizeStickerText(vector.input)).toBe(vector.expected);
  });

  it.each(VECTORS.suggest.map((vector) => [vector._label, vector] as const))('suggère : %s', (_label, vector) => {
    expect(served(suggestStickers(indexFor(vector.input.languages), vector.input.message, optionsOf(vector.input.options)))).toEqual(vector.expected);
  });

  it.each(VECTORS.search.map((vector) => [vector._label, vector] as const))('cherche : %s', (_label, vector) => {
    expect(served(searchStickers(indexFor(vector.input.languages), vector.input.query, optionsOf(vector.input.options)))).toEqual(vector.expected);
  });

  it.each(VECTORS.semantics.map((vector) => [vector._label, vector] as const))('fiche : %s', (_label, vector) => {
    expect(stickerSemanticsIn(indexFor(vector.input.languages), vector.input.id, vector.input.language)).toEqual(vector.expected);
  });
});
