import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { PACK_ROUTE_SEGMENTS, STICKER_REFERENCE_PACK_SLUGS } from '../types/content-pack';
import { STICKER_PACK_LIMITS } from '../types/sticker-pack';
import {
  STICKER_ASSET_MAX_BYTES,
  STICKER_PACK_REVISION_LIMITS,
  STICKER_PACK_TEXT_WHITESPACE,
  readStickerPackRevision,
  stickerAssetFile,
  stickerAssetPath,
  type StickerPackRevisionReading,
  type StickerPackVariant,
} from '../types/sticker-pack-revision';

type Labeled<T> = T & { readonly _label: string };
type Path = readonly (string | number)[];
type Op = { readonly set: Path; readonly value: unknown } | { readonly delete: Path };
type JsonObject = { [key: string]: unknown };

type ReadCase = Labeled<{ readonly input?: unknown; readonly patch?: readonly Op[]; readonly expected: StickerPackRevisionReading }>;

type Vectors = {
  readonly limits: Readonly<Record<string, number>>;
  readonly assetMaxBytes: Readonly<Record<string, number>>;
  readonly text: { readonly whitespace: readonly (readonly [string, string])[] };
  readonly reservedSlugs: readonly string[];
  readonly base: JsonObject;
  readonly read: readonly ReadCase[];
  readonly order: readonly ReadCase[];
  readonly capacity: { readonly manifest: JsonObject; readonly item: JsonObject };
  readonly assetPath: readonly Labeled<{ readonly variant: StickerPackVariant; readonly expected: string }>[];
};

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json', import.meta.url), 'utf8'),
) as Vectors;

/** La loi des textes d'une référence, que le manifeste reprend : un texte qu'il publie, une référence l'accepte. */
type HexRanges = readonly (readonly [string, string])[];
const referenceText = (
  JSON.parse(readFileSync(new URL('../fixtures/sticker-ref/sticker-ref.vectors.json', import.meta.url), 'utf8')) as {
    readonly ranges: { readonly textForbidden: HexRanges; readonly textBlank: HexRanges };
  }
).ranges;

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const containerAt = (root: unknown, path: Path): Record<string | number, unknown> => {
  const parent = path.slice(0, -1).reduce<unknown>((node, key) => (node as Record<string | number, unknown>)[key], root);
  return parent as Record<string | number, unknown>;
};

/** Le patch d'un cas, appliqué comme le décrit le $format : chaque miroir fait de même. */
const patched = (base: JsonObject, patch: readonly Op[]): JsonObject => {
  const copy = clone(base);
  patch.forEach((op) => {
    const path = 'set' in op ? op.set : op.delete;
    const container = containerAt(copy, path);
    const last = path[path.length - 1]!;
    if ('delete' in op) {
      delete container[last];
      return;
    }
    if (Array.isArray(container) && last === container.length) container.push(clone(op.value));
    else container[last] = clone(op.value);
  });
  return copy;
};

const inputOf = (vector: ReadCase): unknown =>
  Object.prototype.hasOwnProperty.call(vector, 'input') ? vector.input : patched(vectors.base, vector.patch ?? []);

const ranges = (pairs: readonly (readonly [string, string])[]): readonly (readonly [number, number])[] =>
  pairs.map(([from, to]) => [Number.parseInt(from, 16), Number.parseInt(to, 16)] as const);

const manifestWith = (count: number, item: JsonObject = vectors.capacity.item): JsonObject => ({
  ...clone(vectors.capacity.manifest),
  items: Array.from({ length: count }, (_, i) => ({ ...clone(item), key: `k-${i}` })),
});

describe('le manifeste d’une version de pack de stickers (#23141, #23143)', () => {
  it.each(vectors.read.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    expect(readStickerPackRevision(inputOf(vector))).toEqual(vector.expected);
  });

  it.each(vectors.order.map((vector) => [vector._label, vector] as const))('ordre : %s', (_label, vector) => {
    expect(readStickerPackRevision(inputOf(vector))).toEqual(vector.expected);
  });

  it('chaque refus de read porte UNE violation, et chaque cas d’order est un refus', () => {
    vectors.read.forEach((vector) => {
      if (!vector.expected.ok) expect(vector.expected.problems, vector._label).toHaveLength(1);
    });
    vectors.order.forEach((vector) => {
      expect(vector.expected.ok, vector._label).toBe(false);
    });
  });

  it('a les plafonds des vecteurs, tous, ceux qu’il emprunte compris', () => {
    expect(STICKER_PACK_REVISION_LIMITS).toEqual(vectors.limits);
    expect(STICKER_ASSET_MAX_BYTES).toEqual(vectors.assetMaxBytes);
  });

  it('a le plafond d’items des propositions : un pack publié en porte autant qu’un pack proposé', () => {
    expect(STICKER_PACK_REVISION_LIMITS.maxItems).toBe(STICKER_PACK_LIMITS.maxItems);
    expect(STICKER_PACK_REVISION_LIMITS.minItems).toBe(STICKER_PACK_LIMITS.minItems);
  });

  it('les espaces de bord sont celles des vecteurs', () => {
    expect(STICKER_PACK_TEXT_WHITESPACE).toEqual(ranges(vectors.text.whitespace));
  });

  it.each([
    ['une espace de tête, à chaque borne de chaque plage', ranges(vectors.text.whitespace), (char: string) => `${char}Miaou`],
    ['une espace de fin, à chaque borne de chaque plage', ranges(vectors.text.whitespace), (char: string) => `Miaou${char}`],
    ['un caractère qu’une référence interdit, à chaque borne de chaque plage', ranges(referenceText.textForbidden), (char: string) => `Mi${char}aou`],
    ['un texte fait d’un seul caractère qui ne montre rien, à chaque borne de chaque plage', ranges(referenceText.textBlank), (char: string) => char],
  ] as const)('refuse %s', (_label, table, place) => {
    table.flatMap(([from, to]) => [from, to]).forEach((code) => {
      const input = patched(vectors.base, [{ set: ['items', 0, 'titles', 'fr'], value: place(String.fromCodePoint(code)) }]);
      expect(readStickerPackRevision(input), code.toString(16)).toEqual({ ok: false, problems: [{ path: 'items.0.titles.fr', code: 'invalid' }] });
    });
  });

  it('admet une espace au milieu d’un texte, et un emoji lié par ZWJ', () => {
    const input = patched(vectors.base, [
      { set: ['items', 0, 'titles', 'fr'], value: 'Bonne nuit' },
      { set: ['items', 0, 'alt'], value: '👨‍👩‍👧' },
    ]);
    expect(readStickerPackRevision(input).ok).toBe(true);
  });

  it('admet le plafond d’items des vecteurs, et refuse un de plus sans parcourir les items', () => {
    const maxItems = vectors.limits['maxItems']!;
    expect(readStickerPackRevision(manifestWith(maxItems)).ok).toBe(true);
    expect(readStickerPackRevision(manifestWith(maxItems + 1))).toEqual({ ok: false, problems: [{ path: 'items', code: 'invalid' }] });
    const broken = { ...vectors.capacity.item, alt: '' };
    expect(readStickerPackRevision(manifestWith(maxItems + 1, broken))).toEqual({ ok: false, problems: [{ path: 'items', code: 'invalid' }] });
  });

  it('admet le plancher d’items des vecteurs, et refuse un de moins', () => {
    const minItems = vectors.limits['minItems']!;
    expect(readStickerPackRevision(manifestWith(minItems)).ok).toBe(true);
    expect(readStickerPackRevision(manifestWith(minItems - 1))).toEqual({ ok: false, problems: [{ path: 'items', code: 'invalid' }] });
  });

  it('a les slugs réservés des vecteurs : les segments d’adresse de l’API, puis les noms que prend la référence', () => {
    expect(vectors.reservedSlugs).toEqual([...PACK_ROUTE_SEGMENTS, ...STICKER_REFERENCE_PACK_SLUGS]);
  });

  it.each(vectors.reservedSlugs.map((slug) => [slug] as const))('refuse le slug réservé « %s »', (slug) => {
    expect(readStickerPackRevision(patched(vectors.base, [{ set: ['pack'], value: slug }]))).toEqual({
      ok: false,
      problems: [{ path: 'pack', code: 'reserved-slug' }],
    });
  });

  it('rend une COPIE : la modifier ne touche pas l’entrée, et l’entrée modifiée ne la touche pas', () => {
    const input = clone(vectors.base);
    const reading = readStickerPackRevision(input);
    if (!reading.ok) throw new Error('le manifeste de base est valide');
    const items = input['items'] as JsonObject[];
    items[0]!['key'] = 'change';
    expect(reading.revision.items[0]!.key).toBe('miaou');
    expect(reading.revision).not.toBe(input);
    expect(reading.revision.items[0]!.variants).not.toBe((items[0]!['variants'] as unknown[]));
    const categories = input['categories'] as JsonObject[];
    categories[0]!['key'] = 'change';
    expect(reading.revision.categories[0]!.key).toBe('chats');
    expect(reading.revision.categories[0]!.labels).not.toBe(categories[0]!['labels']);
  });

  it('ignore un __proto__ venu du fil', () => {
    const input = JSON.parse(JSON.stringify(vectors.base).replace('"pack":', '"__proto__":{"polluted":true},"pack":')) as unknown;
    const reading = readStickerPackRevision(input);
    expect(reading.ok).toBe(true);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

describe('l’adresse d’un actif de pack (#23143)', () => {
  it.each(vectors.assetPath.map((vector) => [vector._label, vector] as const))('%s', (_label, vector) => {
    expect(stickerAssetPath(vector.variant)).toBe(vector.expected);
  });

  it('le fichier est l’empreinte courte et le format, comme dans le cache pré-rempli', () => {
    const [first] = vectors.assetPath;
    expect(stickerAssetFile(first!.variant)).toBe(`${first!.variant.sha256.slice(0, 16)}.${first!.variant.format}`);
  });
});
