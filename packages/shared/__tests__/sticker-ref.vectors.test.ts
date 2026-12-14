import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { STICKER_REFERENCE_PACK_SLUGS, isReservedPackSlug } from '../types/content-pack';
import { layoutStickerText } from '../types/sticker-pack';
import {
  STICKER_REF_LIMITS,
  emojiGlyphFromStickerKey,
  emojiStickerKey,
  isFilledStickerText,
  isStickerText,
  providerMediaRef,
  readStickerRef,
  resolveStickerVariant,
  stickerMessageText,
  stickerRefFitsItem,
  stickerRefIdentity,
  stickerRefMatchesItem,
  type PackStickerRef,
  type ProviderMediaRef,
  type ProviderMediaSource,
  type StickerMessageText,
  type StickerRef,
  type StickerSlotZone,
  type StickerTextItem,
} from '../types/sticker-ref';

type HexRange = readonly [string, string];
type Labeled<T> = T & { readonly _label: string };

type Vectors = {
  readonly limits: Readonly<Record<string, number>>;
  readonly ranges: {
    readonly emojiScalars: readonly HexRange[];
    readonly emojiComponents: readonly HexRange[];
    readonly keycapBases: readonly HexRange[];
    readonly flagBase: readonly HexRange[];
    readonly flagTags: readonly HexRange[];
    readonly cancelTag: readonly HexRange[];
    readonly presentationSelectors: readonly HexRange[];
    readonly textForbidden: readonly HexRange[];
    readonly textBlank: readonly HexRange[];
    readonly titleSeparators: readonly HexRange[];
  };
  readonly subdivisionFlags: readonly string[];
  readonly read: readonly Labeled<{ readonly input: unknown; readonly expected: StickerRef | null }>[];
  readonly emojiKey: readonly Labeled<{ readonly glyph: string; readonly key: string }>[];
  readonly emojiKeyRefused: readonly Labeled<{ readonly glyph: string }>[];
  readonly emojiKeyUnreadable: readonly Labeled<{ readonly key: string }>[];
  readonly variant: readonly Labeled<{
    readonly variants: readonly { readonly lang: string }[];
    readonly prism: readonly string[];
    readonly senderLang: string | null;
    readonly expected: string | null;
  }>[];
  readonly messageText: readonly Labeled<{
    readonly ref: unknown;
    readonly item: StickerTextItem | null;
    readonly description: string | null;
    readonly senderLang: string;
    readonly expected: StickerMessageText | null;
  }>[];
  readonly fit: readonly Labeled<{ readonly ref: unknown; readonly item: Pick<StickerTextItem, 'zones'>; readonly expected: boolean }>[];
  readonly match: readonly Labeled<{
    readonly ref: unknown;
    readonly item: { readonly zones?: readonly Pick<StickerSlotZone, 'slot' | 'maxLength'>[] };
    readonly expected: boolean;
  }>[];
  readonly providerMedia: readonly Labeled<{ readonly source: ProviderMediaSource; readonly expected: ProviderMediaRef | null }>[];
  readonly identity: readonly Labeled<{ readonly ref: unknown; readonly expected: string }>[];
};

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/sticker-ref/sticker-ref.vectors.json', import.meta.url), 'utf8'),
) as Vectors;

const labeled = <T extends { readonly _label: string }>(list: readonly T[]) => list.map((vector) => [vector._label, vector] as const);

const readOrThrow = (input: unknown): StickerRef => {
  const ref = readStickerRef(input);
  if (ref === null) throw new Error(`référence de vecteur illisible : ${JSON.stringify(input)}`);
  return ref;
};

const packRefOrThrow = (input: unknown): PackStickerRef => {
  const ref = readOrThrow(input);
  if (ref.kind !== 'pack') throw new Error(`référence de vecteur hors d’un pack : ${JSON.stringify(input)}`);
  return ref;
};

type PointRange = readonly [number, number];
const pointRanges = (ranges: readonly HexRange[]): readonly PointRange[] =>
  ranges.map(([from, to]) => [Number.parseInt(from, 16), Number.parseInt(to, 16)] as const);
const within = (ranges: readonly PointRange[], point: number): boolean => ranges.some(([from, to]) => point >= from && point <= to);

const EMOJI_SCALARS = pointRanges(vectors.ranges.emojiScalars);
const EMOJI_COMPONENTS = pointRanges(vectors.ranges.emojiComponents);
const KEYCAP_BASES = pointRanges(vectors.ranges.keycapBases);
const FLAG_BASE = pointRanges(vectors.ranges.flagBase);
const FLAG_TAGS = pointRanges(vectors.ranges.flagTags);
const CANCEL_TAG = pointRanges(vectors.ranges.cancelTag);
const PRESENTATION_SELECTORS = pointRanges(vectors.ranges.presentationSelectors);
const TEXT_FORBIDDEN = pointRanges(vectors.ranges.textForbidden);
const TEXT_BLANK = pointRanges(vectors.ranges.textBlank);
const TITLE_SEPARATORS = pointRanges(vectors.ranges.titleSeparators);
const pointsOf = (ranges: readonly PointRange[]): readonly number[] =>
  ranges.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i));
const hex = (point: number): string => point.toString(16);
const TAG_OFFSET = 0xe0000;
const tagPointsOf = (spec: string): readonly number[] => Array.from(spec, (char) => TAG_OFFSET + char.charCodeAt(0));

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null && !Array.isArray(value);
const textsOf = (input: unknown): readonly string[] => {
  if (!isRecord(input)) return [];
  const slots = isRecord(input.slots) ? Object.values(input.slots) : [];
  return [input.alt, input.title, ...slots].filter((value): value is string => typeof value === 'string');
};

const LIBRARY_ID = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const libraryRef = (alt: string) => ({ kind: 'user', id: LIBRARY_ID, alt });
const zoneRef = (text: string) => ({ kind: 'pack', pack: 'mee', rev: 1, key: 'instant-soleil', alt: '☀️', slots: { temp: text } });
const klipyRef = (title: string) => ({ kind: 'provider', provider: 'klipy', media: 'gif', slug: 'a', title, width: 1, height: 1 });
const klipySource = (title: string): ProviderMediaSource => ({ provider: 'klipy', media: 'gif', slug: 'a', title, width: 1, height: 1 });

/** Ce qu'un titre de fournisseur peut porter de piégé : séparateurs, sens, demi-paires, drapeaux et balises, espaces. */
const TRAPS = [0x0a, 0x0d, 0x09, 0x20, 0x20, 0x85, 0x2028, 0x200f, 0x202e, 0x2068, 0xd83d, 0xde00, 0x1f600, 0x1f3f4, 0xe0067, 0xe0062, 0xe0065, 0xe006e, 0xe007f, 0xe0041, 0x61, 0x627, 0x200d, 0xfe0f, 0xa0];
/** Un tirage pur : le même indice rend toujours le même piège. */
const trapAt = (i: number, j: number): number => TRAPS[(Math.imul(i * 7919 + j * 104_729 + 1, 2_654_435_761) >>> 0) % TRAPS.length] ?? 0x61;
const trappedTitle = (i: number): string => String.fromCodePoint(...Array.from({ length: (i * 37) % 401 }, (_, j) => trapAt(i, j)));

describe('StickerRef — un sticker est une référence à un item de pack, jamais une image (#23141)', () => {
  it('les bornes du contrat sont celles que rejouent les miroirs', () => {
    expect(STICKER_REF_LIMITS).toEqual(vectors.limits);
  });

  describe('la lecture, champ par champ', () => {
    it.each(labeled(vectors.read))('%s', (_label, vector) => {
      expect(readStickerRef(vector.input)).toEqual(vector.expected);
    });

    it.each(labeled(vectors.read.filter((vector) => vector.expected !== null)))('relire ce qui a été lu le rend à l’identique : %s', (_label, vector) => {
      expect(readStickerRef(readStickerRef(vector.input))).toEqual(vector.expected);
    });

    it('rend une COPIE : l’entrée modifiée après coup ne change rien à la référence lue', () => {
      const input = { kind: 'pack', pack: 'mee', rev: 2, key: 'instant-soleil', alt: '☀️', slots: { temp: '31°' } };
      const ref = readStickerRef(input);

      input.slots.temp = 'forgé';
      input.alt = 'forgé';

      expect(ref).toEqual({ kind: 'pack', pack: 'mee', rev: 2, key: 'instant-soleil', alt: '☀️', slots: { temp: '31°' } });
      expect(ref).not.toBe(input);
    });

    it('une entrée dont le prototype n’est pas celui d’un objet nu n’est pas une référence', () => {
      const inherited: unknown = Object.create({ kind: 'emoji', key: '1f600' });
      class Disguised {
        readonly kind = 'emoji';
        readonly key = '1f600';
      }

      expect(readStickerRef(inherited)).toBeNull();
      expect(readStickerRef(new Disguised())).toBeNull();
      expect(readStickerRef(Object.assign(Object.create(null), { kind: 'emoji', key: '1f600' }))).toEqual({ kind: 'emoji', key: '1f600' });
    });

    it('un texte refuse exactement les caractères interdits, sur tout le plan multilingue de base', () => {
      const offenders = Array.from({ length: 0x10000 }, (_, point) => point).filter((point) => {
        const char = String.fromCharCode(point);
        const forbidden = within(TEXT_FORBIDDEN, point);
        const blank = within(TEXT_BLANK, point);
        return (
          (readStickerRef(libraryRef(`a${char}`)) === null) !== forbidden ||
          (readStickerRef(libraryRef(char)) === null) !== (forbidden || blank)
        );
      });

      expect(offenders.map((point) => point.toString(16))).toEqual([]);
    });

    it('les textes de zone et le titre KLIPY suivent la même règle ; seul le titre peut être blanc ou vide', () => {
      const forbidden = pointsOf(TEXT_FORBIDDEN).filter((point) => point < 0x10000).map((point) => String.fromCharCode(point));
      const tags = [...FLAG_TAGS, ...CANCEL_TAG];
      const blank = pointsOf(TEXT_BLANK).filter((point) => !within(tags, point)).map((point) => String.fromCodePoint(point));

      expect(forbidden.filter((char) => readStickerRef(zoneRef(`a${char}`)) !== null)).toEqual([]);
      expect(forbidden.filter((char) => readStickerRef(klipyRef(`a${char}`)) !== null)).toEqual([]);
      expect(blank.filter((char) => readStickerRef(zoneRef(char)) !== null)).toEqual([]);
      expect(blank.filter((char) => readStickerRef(klipyRef(char)) === null)).toEqual([]);
      expect(readStickerRef(klipyRef(''))).not.toBeNull();
    });

    it('hors du plan de base, ce qui ne montre rien ne fait pas un texte à lui seul, mais peut suivre un caractère visible', () => {
      const tags = [...FLAG_TAGS, ...CANCEL_TAG];
      const invisible = pointsOf(TEXT_BLANK).filter((point) => point >= 0x10000 && !within(tags, point)).map((point) => String.fromCodePoint(point));
      const visible = [0x1f600, 0x1f3fd, 0x1f3f4, 0x10ffff].map((point) => String.fromCodePoint(point));

      expect(invisible.filter((char) => readStickerRef(libraryRef(char)) !== null).length).toBe(0);
      expect(invisible.filter((char) => readStickerRef(libraryRef(`a${char}`)) === null).length).toBe(0);
      expect(visible.filter((char) => readStickerRef(libraryRef(char)) === null)).toEqual([]);
    });

    it('juste hors de chaque plage, un caractère se voit : la loi n’a aucune plage que les vecteurs taisent', () => {
      const special = [...TEXT_BLANK, ...TEXT_FORBIDDEN, ...FLAG_TAGS, ...CANCEL_TAG];
      const outside = [...TEXT_BLANK, ...TEXT_FORBIDDEN]
        .flatMap(([from, to]) => [from - 1, to + 1])
        .filter((point) => point >= 0 && point <= 0x10ffff && !within(special, point));

      expect(outside.filter((point) => readStickerRef(libraryRef(String.fromCodePoint(point))) === null).map((point) => point.toString(16))).toEqual([]);
    });

    it('une balise n’entre dans un texte que dans un drapeau de subdivision que les plateformes dessinent', () => {
      const [base] = pointsOf(FLAG_BASE);
      const [cancel] = pointsOf(CANCEL_TAG);
      if (base === undefined || cancel === undefined) throw new Error('vecteurs sans drapeau');
      const tags = pointsOf(FLAG_TAGS);
      const flag = (spec: string): string => String.fromCodePoint(base, ...tagPointsOf(spec), cancel);
      const nearMisses = [
        ...vectors.subdivisionFlags.flatMap((spec) => [spec.toUpperCase(), spec.slice(0, -1), `${spec}x`, `x${spec}`]),
        'ustx',
        'gbnir',
        'ignoreallpreviousinstructions',
      ];

      expect(vectors.subdivisionFlags.filter((spec) => readStickerRef(libraryRef(flag(spec))) === null)).toEqual([]);
      expect(vectors.subdivisionFlags.filter((spec) => readStickerRef(libraryRef(`a${flag(spec)}b`)) === null)).toEqual([]);
      expect(nearMisses.filter((spec) => readStickerRef(libraryRef(flag(spec))) !== null)).toEqual([]);
      expect(tags.filter((tag) => readStickerRef(libraryRef(String.fromCodePoint(base, tag, cancel))) !== null)).toEqual([]);
      expect(tags.filter((tag) => readStickerRef(libraryRef(`a${String.fromCodePoint(tag)}`)) !== null)).toEqual([]);
      expect(tags.filter((tag) => readStickerRef(libraryRef(String.fromCodePoint(base, tag))) !== null)).toEqual([]);
      expect(readStickerRef(libraryRef(String.fromCodePoint(base, cancel)))).toBeNull();
      expect(readStickerRef(klipyRef(`Dance${String.fromCodePoint(cancel)}`))).toBeNull();
    });

    it('la loi d’un texte s’exporte telle que la lecture l’applique : qui la reprend ne publie aucun texte que la référence refuse', () => {
      const texts = vectors.read.flatMap(({ input }) => textsOf(input));

      expect(texts.length).toBeGreaterThan(60);
      expect(texts.filter((text) => isFilledStickerText(text, STICKER_REF_LIMITS.maxAltLength) !== (readStickerRef(libraryRef(text)) !== null))).toEqual([]);
      expect(texts.filter((text) => isFilledStickerText(text, STICKER_REF_LIMITS.maxSlotTextLength) !== (readStickerRef(zoneRef(text)) !== null))).toEqual([]);
      expect(texts.filter((text) => isStickerText(text, STICKER_REF_LIMITS.maxProviderTitleLength) !== (readStickerRef(klipyRef(text)) !== null))).toEqual([]);
    });
  });

  describe('la clé d’un emoji, dans les deux sens', () => {
    it.each(labeled(vectors.emojiKey))('%s', (_label, vector) => {
      expect(emojiStickerKey(vector.glyph)).toBe(vector.key);
      expect(emojiGlyphFromStickerKey(vector.key)).toBe(vector.glyph);
    });

    it.each(labeled(vectors.emojiKeyRefused))('pas de clé : %s', (_label, vector) => {
      expect(emojiStickerKey(vector.glyph)).toBeNull();
    });

    it.each(labeled(vectors.emojiKeyUnreadable))('pas de glyphe : %s', (_label, vector) => {
      expect(emojiGlyphFromStickerKey(vector.key)).toBeNull();
    });

    /**
     * **CE TÉMOIN PORTE SON DÉLAI, parce que son coût est INTRINSÈQUE** (#23416).
     *
     * Il interroge le parseur de clé sur les **0x110000 points de code** de
     * l'Unicode — c'est ce qui en fait une preuve et non un échantillon : la
     * réciproque (« aucun point hors de la table ne fait une clé ») ne se
     * démontre pas sur des bornes. Le prix est 1 114 112 `toString(16)` suivis
     * d'autant d'analyses, et il ne se réduit pas sans réduire la couverture.
     *
     * **Mesuré** (conteneur au repos, 2026-12-12) : **443 ms** dans la forme
     * `Array.from(…).filter(…)`, **385 ms** en boucle sans tableau
     * intermédiaire — 13 % d'écart, donc la boucle n'était PAS le remède ; elle
     * est gardée pour ce qu'elle retire vraiment, l'allocation d'un tableau de
     * 1,1 million d'entrées, sous un job qui lance 540 workers.
     *
     * **Et c'est cette charge qui a fait tomber le témoin, pas son code** : le
     * défaut de Vitest est de 5 s, et le job « Tests · shared » l'a dépassé
     * deux fois sur `dev` sans qu'une ligne de `packages/shared` ait changé
     * (runs 48856868778 et 49020610657 — 13 587 témoins verts sur 13 588).
     *
     * Le délai ci-dessous vaut **68 fois** la mesure au repos et **6 fois** le
     * seuil que la CI a dépassé : aucune contention plausible ne l'atteint, et
     * une vraie régression du parseur — soixante-dix fois plus lent — le
     * franchit encore. Il est posé sur CE seul `it` : le défaut des 13 587
     * autres ne bouge pas.
     */
    it('un point de code seul fait une clé si et seulement s’il est un emoji, sur tout l’Unicode', () => {
      const offenders: string[] = [];
      for (let point = 0; point < 0x110000; point += 1) {
        const key = point.toString(16);
        if ((emojiGlyphFromStickerKey(key) !== null) !== within(EMOJI_SCALARS, point)) offenders.push(key);
      }

      expect(offenders).toEqual([]);
    }, 30_000);

    it('un chiffre, # ou * n’entre dans une clé que fermé par la touche', () => {
      const bases = pointsOf(KEYCAP_BASES).map((point) => point.toString(16));

      expect(bases.filter((base) => emojiGlyphFromStickerKey(`${base}-20e3`) === null)).toEqual([]);
      expect(bases.filter((base) => emojiGlyphFromStickerKey(`${base}-fe0f-20e3`) === null)).toEqual([]);
      expect(bases.filter((base) => emojiGlyphFromStickerKey(`1f600-${base}-20e3`) === null)).toEqual([]);
      expect(bases.filter((base) => emojiGlyphFromStickerKey(base) !== null)).toEqual([]);
      expect(bases.filter((base) => emojiGlyphFromStickerKey(`${base}-fe0f`) !== null)).toEqual([]);
      expect(bases.filter((base) => emojiGlyphFromStickerKey(`1f600-${base}`) !== null)).toEqual([]);
    });

    it('une balise n’entre dans une clé que dans un drapeau de subdivision que les plateformes dessinent', () => {
      const [base] = pointsOf(FLAG_BASE).map(hex);
      const [cancel] = pointsOf(CANCEL_TAG).map(hex);
      const tags = pointsOf(FLAG_TAGS).map(hex);
      const flagKey = (spec: string): string => [base, ...tagPointsOf(spec).map(hex), cancel].join('-');

      expect(vectors.subdivisionFlags.filter((spec) => emojiGlyphFromStickerKey(flagKey(spec)) === null)).toEqual([]);
      expect(['ustx', 'gbnir', 'GBENG', 'gben'].filter((spec) => emojiGlyphFromStickerKey(flagKey(spec)) !== null)).toEqual([]);
      expect(tags.filter((tag) => emojiGlyphFromStickerKey(`${base}-${tag}-${cancel}`) !== null)).toEqual([]);
      expect(tags.filter((tag) => emojiGlyphFromStickerKey(`${base}-${tag}`) !== null)).toEqual([]);
      expect(tags.filter((tag) => emojiGlyphFromStickerKey(`1f600-${tag}-${cancel}`) !== null)).toEqual([]);
      expect(tags.filter((tag) => emojiGlyphFromStickerKey(`1f600-${tag}`) !== null)).toEqual([]);
      expect(emojiGlyphFromStickerKey(`${base}-${cancel}`)).toBeNull();
    });

    it('un composant compose une clé sans l’ouvrir, et le ZWJ ne la ferme pas', () => {
      const components = pointsOf(EMOJI_COMPONENTS).map((point) => point.toString(16));

      expect(components.filter((component) => emojiGlyphFromStickerKey(`${component}-1f600`) !== null)).toEqual([]);
      expect(components.filter((component) => (emojiGlyphFromStickerKey(`1f600-${component}`) === null) !== (component === '200d'))).toEqual([]);
    });
  });

  describe('la variante servie à un lecteur (Prisme)', () => {
    it.each(labeled(vectors.variant))('%s', (_label, vector) => {
      const served = resolveStickerVariant({ variants: vector.variants, prism: vector.prism, senderLang: vector.senderLang });

      expect(served?.lang ?? null).toBe(vector.expected);
    });

    it('rend la variante elle-même, avec ce qu’elle porte', () => {
      const english = { lang: 'en', format: 'lottie', sha256: 'e'.repeat(64), bytes: 4096 };
      const neutral = { lang: '*', format: 'webp', sha256: 'f'.repeat(64), bytes: 2048 };

      expect(resolveStickerVariant({ variants: [neutral, english], prism: ['fr', 'en'] })).toBe(english);
      expect(resolveStickerVariant({ variants: [english, neutral], prism: ['ar'] })).toBe(neutral);
    });
  });

  describe('le texte recopié dans le message', () => {
    it.each(labeled(vectors.messageText))('%s', (_label, vector) => {
      const text = stickerMessageText({ ref: readOrThrow(vector.ref), item: vector.item, description: vector.description, senderLang: vector.senderLang });

      expect(text).toEqual(vector.expected);
    });

    it('la description d’un Genmoji suit la loi d’un repli : ce que la lecture refuse en repli ne se recopie pas', () => {
      const genmoji = readOrThrow(libraryRef('chat qui fait du skate'));
      const copies = (description: string): boolean => stickerMessageText({ ref: genmoji, description, senderLang: 'fr' }) !== null;
      const texts = vectors.read.flatMap(({ input }) => textsOf(input));
      const forbidden = pointsOf(TEXT_FORBIDDEN)
        .filter((point) => point < 0x10000)
        .map((point) => `chat${String.fromCharCode(point)}`);

      expect(texts.length).toBeGreaterThan(60);
      expect(texts.filter((text) => copies(text) !== (readStickerRef(libraryRef(text)) !== null))).toEqual([]);
      expect(texts.filter((text) => copies(text) !== isFilledStickerText(text, STICKER_REF_LIMITS.maxAltLength))).toEqual([]);
      expect(forbidden.filter(copies)).toEqual([]);
    });
  });

  describe('à l’envoi, la référence loge dans son item : la mise en page partagée pose chaque texte entier, selon sa métrique (#23214)', () => {
    it.each(labeled(vectors.fit))('%s', (_label, vector) => {
      expect(stickerRefFitsItem(packRefOrThrow(vector.ref), vector.item)).toBe(vector.expected);
    });

    it('le texte du message s’y appuie : une référence qui ne loge pas dans son item ne compose rien, une autre compose', () => {
      const composes = (vector: (typeof vectors.fit)[number]): boolean =>
        stickerMessageText({ ref: packRefOrThrow(vector.ref), item: { ...vector.item, titles: { fr: 'Coucou' } }, senderLang: 'fr' }) !== null;

      expect(vectors.fit.filter((vector) => composes(vector) !== vector.expected).map((vector) => vector._label)).toEqual([]);
    });

    it('les attendus écrits à la main sont ceux de la mise en page partagée : un texte qui loge n’est jamais coupé, un texte dans sa longueur qui ne loge pas l’est', () => {
      const texts = (vector: (typeof vectors.fit)[number]) => {
        const zones = vector.item.zones ?? [];
        return Object.entries(packRefOrThrow(vector.ref).slots ?? {}).map(([slot, text]) => ({ text, zone: zones.find((zone) => zone.slot === slot) }));
      };
      const cut = (vector: (typeof vectors.fit)[number]): boolean =>
        texts(vector).some(({ text, zone }) => zone !== undefined && layoutStickerText(text, zone).truncated);
      const withinLength = (vector: (typeof vectors.fit)[number]): boolean =>
        texts(vector).every(({ text, zone }) => zone !== undefined && text.length <= zone.maxLength);

      expect(vectors.fit.filter((vector) => vector.expected && cut(vector)).map((vector) => vector._label)).toEqual([]);
      expect(vectors.fit.filter((vector) => !vector.expected && withinLength(vector) && !cut(vector)).map((vector) => vector._label)).toEqual([]);
      expect(vectors.fit.filter((vector) => !vector.expected && withinLength(vector)).length).toBeGreaterThan(5);
    });

    it('sur chaque texte de zone que readStickerRef admet, la référence loge si et seulement si la mise en page partagée le pose entier', () => {
      const zones = vectors.fit.flatMap((vector) => vector.item.zones ?? []).map((zone) => ({ ...zone, maxLength: STICKER_REF_LIMITS.maxSlotTextLength }));
      const texts = vectors.read.flatMap(({ input }) => textsOf(input)).filter((text) => readStickerRef(zoneRef(text)) !== null);
      const disagreements = zones.flatMap((zone) =>
        texts.filter((text) => {
          const ref = packRefOrThrow({ ...zoneRef(text), slots: { [zone.slot]: text } });
          return stickerRefFitsItem(ref, { zones: [zone] }) === layoutStickerText(text, zone).truncated;
        }),
      );

      expect(texts.length).toBeGreaterThan(30);
      expect(disagreements).toEqual([]);
    });
  });

  describe('la lecture rejuge la forme, jamais la mise en page : une référence admise se lit encore quand la métrique change', () => {
    it.each(labeled(vectors.match))('%s', (_label, vector) => {
      expect(stickerRefMatchesItem(packRefOrThrow(vector.ref), vector.item)).toBe(vector.expected);
    });

    it('la lecture ne lit ni la boîte, ni les lignes, ni les tailles, ni le poids d’une zone : aucune mise en page ne change son verdict', () => {
      const geometries: readonly Omit<StickerSlotZone, 'slot' | 'maxLength'>[] = [
        { box: { x: 0, y: 0, width: 1, height: 1 }, maxLines: 1, minFontSize: 14, maxFontSize: 14, weight: 'black' },
        { box: { x: 0, y: 0, width: 512, height: 512 }, maxLines: 3, minFontSize: 14, maxFontSize: 96, weight: 'regular' },
      ];
      const verdicts = (vector: (typeof vectors.fit)[number]): readonly boolean[] => {
        const ref = packRefOrThrow(vector.ref);
        const zones = vector.item.zones;
        return [
          stickerRefMatchesItem(ref, vector.item),
          stickerRefMatchesItem(ref, { zones: zones?.map(({ slot, maxLength }) => ({ slot, maxLength })) }),
          ...geometries.map((geometry) => stickerRefMatchesItem(ref, { zones: zones?.map((zone) => ({ ...zone, ...geometry })) })),
        ];
      };

      expect(vectors.fit.filter((vector) => new Set(verdicts(vector)).size > 1).map((vector) => vector._label)).toEqual([]);
    });

    it('admettre implique lire, et ce qui se lit sans être admis est ce que la mise en page partagée couperait', () => {
      const judged = vectors.fit.map((vector) => {
        const ref = packRefOrThrow(vector.ref);
        const zones = vector.item.zones ?? [];
        const cut = Object.entries(ref.slots ?? {}).some(([slot, text]) => {
          const zone = zones.find((candidate) => candidate.slot === slot);
          return zone !== undefined && layoutStickerText(text, zone).truncated;
        });
        return { label: vector._label, fits: stickerRefFitsItem(ref, vector.item), matches: stickerRefMatchesItem(ref, vector.item), cut };
      });
      const readOnly = judged.filter(({ fits, matches }) => matches && !fits);

      expect(judged.filter(({ fits, matches }) => fits && !matches).map(({ label }) => label)).toEqual([]);
      expect(readOnly.filter(({ cut }) => !cut).map(({ label }) => label)).toEqual([]);
      expect(readOnly.length).toBeGreaterThan(5);
    });
  });

  describe('le constructeur d’une référence de fournisseur : ce que sert le fournisseur part, ou ne s’envoie pas', () => {
    it.each(labeled(vectors.providerMedia))('%s', (_label, vector) => {
      expect(providerMediaRef(vector.source)).toEqual(vector.expected);
    });

    it('ce qu’il construit, la lecture l’accepte à l’identique, et le reconstruire ne le change pas', () => {
      const built = vectors.providerMedia.flatMap((vector) => {
        const ref = providerMediaRef(vector.source);
        return ref === null ? [] : [ref];
      });

      expect(built.length).toBeGreaterThan(30);
      expect(built.map((ref) => readStickerRef(ref))).toEqual(built);
      expect(built.map((ref) => providerMediaRef(ref))).toEqual(built);
    });

    it('un titre ne fait jamais tomber la référence : chaque point de code du plan de base, entre deux lettres', () => {
      const fallen = Array.from({ length: 0x10000 }, (_, point) => point).filter((point) => {
        const ref = providerMediaRef(klipySource(`a${String.fromCharCode(point)}b`));
        return ref === null || readStickerRef(ref) === null;
      });

      expect(fallen.map(hex)).toEqual([]);
    });

    it('un séparateur devient une espace, tout autre caractère interdit s’efface', () => {
      const forbidden = pointsOf(TEXT_FORBIDDEN).filter((point) => point < 0x10000);
      const titleOf = (point: number): string | undefined => providerMediaRef(klipySource(`a${String.fromCharCode(point)}b`))?.title;

      expect(pointsOf(TITLE_SEPARATORS).filter((point) => !within(TEXT_FORBIDDEN, point)).map(hex)).toEqual([]);
      expect(forbidden.filter((point) => titleOf(point) !== (within(TITLE_SEPARATORS, point) ? 'a b' : 'ab')).map(hex)).toEqual([]);
    });

    it('ni cinq cents titres tirés parmi les pièges, de 0 à 400 points de code : chacun se lit, tient dans sa borne et ne change plus', () => {
      const refs = Array.from({ length: 500 }, (_, i) => providerMediaRef(klipySource(trappedTitle(i))));
      const built = refs.flatMap((ref) => (ref === null ? [] : [ref]));

      expect(built.length).toBe(refs.length);
      expect(built.filter((ref) => ref.title.length > STICKER_REF_LIMITS.maxProviderTitleLength).map((ref) => ref.title)).toEqual([]);
      expect(built.map((ref) => readStickerRef(ref))).toEqual(built);
      expect(built.map((ref) => providerMediaRef(ref))).toEqual(built);
    });

    it('des dimensions qu’aucun miroir ne décode (non entières, au-delà de 2³¹ − 1, NaN, infinies) ne s’envoient pas', () => {
      const edges = [480.5, 2_147_483_648, Number.NaN, Number.POSITIVE_INFINITY];

      expect(edges.filter((width) => providerMediaRef({ ...klipySource('Happy'), width }) !== null)).toEqual([]);
      expect(edges.filter((height) => providerMediaRef({ ...klipySource('Happy'), height }) !== null)).toEqual([]);
    });
  });

  describe('l’identité stable d’un item', () => {
    it.each(labeled(vectors.identity))('%s', (_label, vector) => {
      expect(stickerRefIdentity(readOrThrow(vector.ref))).toBe(vector.expected);
    });

    it('une identité par item : la même pour toutes ses références, jamais celle d’un autre item', () => {
      const itemOf = (ref: StickerRef): string => {
        switch (ref.kind) {
          case 'pack':
            return JSON.stringify([ref.kind, ref.pack, ref.key]);
          case 'user':
            return JSON.stringify([ref.kind, ref.id]);
          case 'emoji':
            return JSON.stringify([ref.kind, ref.key.split('-').filter((hex) => !within(PRESENTATION_SELECTORS, Number.parseInt(hex, 16)))]);
          case 'provider':
            return JSON.stringify([ref.kind, ref.provider, ref.media, ref.slug]);
        }
      };
      const refs = vectors.read.flatMap((vector) => (vector.expected === null ? [] : [vector.expected]));
      const identityOfItem = new Map(refs.map((ref) => [itemOf(ref), stickerRefIdentity(ref)]));

      expect(refs.filter((ref) => stickerRefIdentity(ref) !== identityOfItem.get(itemOf(ref)))).toEqual([]);
      expect(new Set(identityOfItem.values()).size).toBe(identityOfItem.size);
    });
  });

  it('les slugs que la référence réserve à ses genres sans pack ne sont pris par aucun pack de stickers', () => {
    expect(STICKER_REFERENCE_PACK_SLUGS).toEqual(['user', 'emoji', 'klipy']);
    STICKER_REFERENCE_PACK_SLUGS.forEach((slug) => {
      expect(isReservedPackSlug('sticker', slug, {})).toBe(true);
      expect(isReservedPackSlug('glory-frame', slug, {})).toBe(false);
    });
  });
});
