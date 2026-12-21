import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it, vi } from 'vitest';

import {
  STICKER_LINE_HEIGHT,
  STICKER_PACK_LIMITS,
  STICKER_TEXT_WEIGHTS,
  fitStickerText,
  layoutStickerText,
  stickerGlyphAdvance,
  stickerTextClusters,
  stickerTextDirection,
  stickerTextSegments,
  stickerTextWidth,
  stickerZoneGlyphClass,
  validateStickerPackManifest,
} from '../types/sticker-pack';
import { STICKER_ZONE_FONTS, type StickerZoneFont } from '../types/sticker-zone-fonts';
import type { StickerTextDirection, StickerTextLayout, StickerTextWeight, StickerTextZone } from '../types/sticker-pack';

type Zone = Pick<StickerTextZone, 'box' | 'maxLines' | 'minFontSize' | 'maxFontSize' | 'weight' | 'font'>;
type LayoutVector = { readonly _label: string; readonly text: string; readonly zone: Zone; readonly expected: StickerTextLayout };
type DirectionVector = { readonly _label: string; readonly text: string; readonly expected: StickerTextDirection };
type ClusterVector = { readonly _label: string; readonly text: string; readonly expected: readonly string[] };
type Ranges = readonly (readonly [string, string])[];
type Constants = {
  readonly lineHeight: number;
  readonly ellipsis: string;
  readonly weights: Readonly<Record<StickerTextWeight, number>>;
  readonly advances: { readonly space: number; readonly narrow: number; readonly wide: number; readonly fullWidth: number; readonly capital: number; readonly other: number };
  readonly fullWidthFrom: string;
  readonly narrow: readonly string[];
  readonly wide: readonly string[];
  readonly spaces: readonly string[];
  readonly clusterExtenders: Ranges;
  readonly clusterJoiners: Ranges;
  readonly ideographic: Ranges;
  readonly rtlRanges: Ranges;
  readonly directionMarks: { readonly ltr: readonly string[]; readonly rtl: readonly string[] };
  readonly isolates: { readonly open: readonly string[]; readonly close: string };
  readonly zoneFontWide: readonly string[];
  readonly zoneFontCapitals: Ranges;
  readonly zoneFontSmalls: Ranges;
  readonly zoneFontSymbols: Ranges;
  readonly zoneFonts: Readonly<Record<string, StickerZoneFont>>;
};

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/sticker-text-layout/sticker-text-layout.vectors.json', import.meta.url), 'utf8'),
) as {
  readonly constants: Constants;
  readonly layouts: readonly LayoutVector[];
  readonly clusters: readonly ClusterVector[];
  readonly directions: readonly DirectionVector[];
};

const { constants } = vectors;
const hex = (value: string): number => Number.parseInt(value, 16);
const glyph = (value: string): string => String.fromCodePoint(hex(value));
const LAST_CODE_POINT = 0x10ffff;
const isSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdfff;
vi.setConfig({ testTimeout: 30_000 });

const everyCodePoint = (): readonly number[] =>
  Array.from({ length: LAST_CODE_POINT + 1 }, (_, code) => code).filter((code) => !isSurrogate(code));

const expectedAdvance = (code: number): number => {
  const char = String.fromCodePoint(code);
  if (code === 0x20) return constants.advances.space;
  if (constants.narrow.includes(char)) return constants.advances.narrow;
  if (constants.wide.includes(char)) return constants.advances.wide;
  if (code >= hex(constants.fullWidthFrom)) return constants.advances.fullWidth;
  if (code >= 0x41 && code <= 0x5a) return constants.advances.capital;
  return constants.advances.other;
};

const inRanges = (code: number, ranges: Ranges): boolean => ranges.some(([from, to]) => code >= hex(from) && code <= hex(to));

/** La classe d'un glyphe dans une police de zone, lue dans les seules constantes des vecteurs (#23530). */
const expectedZoneClass = (code: number): keyof StickerZoneFont['advances'] | null => {
  const char = String.fromCodePoint(code);
  if (code === 0x20) return 'space';
  if (constants.narrow.includes(char)) return 'narrow';
  if (constants.wide.includes(char) || constants.zoneFontWide.includes(char)) return 'wide';
  if (inRanges(code, constants.zoneFontCapitals)) return 'capital';
  if (inRanges(code, constants.zoneFontSmalls)) return 'small';
  return inRanges(code, constants.zoneFontSymbols) ? 'symbol' : null;
};

const knownFont = (font: string | undefined): StickerZoneFont | undefined =>
  font !== undefined && Object.prototype.hasOwnProperty.call(constants.zoneFonts, font) ? constants.zoneFonts[font] : undefined;

const expectedFontAdvance = (code: number, font: string | undefined): number => {
  const known = knownFont(font);
  const glyphClass = known === undefined ? null : expectedZoneClass(code);
  return known !== undefined && glyphClass !== null ? known.advances[glyphClass] : expectedAdvance(code);
};

const expectedFactor = (weight: StickerTextWeight, font: string | undefined): number => (knownFont(font) === undefined ? constants.weights[weight] : 1);
const inRtlRange = (code: number): boolean => inRanges(code, constants.rtlRanges);
const LETTER = /\p{L}/u;
const ALEPH = 'א';

/**
 * Une lecture de la règle 1 : la définition, ou une lecture de travers qu'un miroir pourrait faire — la
 * segmentation en graphèmes de la plateforme, la seule catégorie Mn, ou la règle privée d'une de ses tables.
 */
type ClusterReading = 'definition' | 'platform' | 'mn-only' | 'no-extenders' | 'no-joiners' | 'no-pairs';

const GRAPHEMES = new Intl.Segmenter('en', { granularity: 'grapheme' });
const isRegionalIndicator = (code: number): boolean => code >= 0x1f1e6 && code <= 0x1f1ff;

/** Les grappes de la règle 1, écrites au plus court : chaque glyphe prolonge la grappe en cours ou en commence une. */
const clustersOf =
  (reading: ClusterReading) =>
  (value: string): readonly string[] => {
    if (reading === 'platform') return [...GRAPHEMES.segment(value)].map((part) => part.segment);
    const glyphs = [...value];
    return glyphs.reduce<{ readonly parts: readonly string[]; readonly regional: number }>(
      ({ parts, regional }, glyph, i) => {
        const code = glyph.codePointAt(0) ?? 0;
        const previous = glyphs[i - 1]?.codePointAt(0);
        const continues =
          i > 0 &&
          ((reading === 'mn-only' ? /\p{Mn}/u : /\p{M}/u).test(glyph) ||
            (reading !== 'no-extenders' && inRanges(code, constants.clusterExtenders)) ||
            (reading !== 'no-joiners' && previous !== undefined && inRanges(previous, constants.clusterJoiners)) ||
            (reading !== 'no-pairs' && isRegionalIndicator(code) && regional % 2 === 1));
        const grown = continues ? [...parts.slice(0, -1), `${parts[parts.length - 1] ?? ''}${glyph}`] : [...parts, glyph];
        return { parts: grown, regional: isRegionalIndicator(code) ? regional + 1 : 0 };
      },
      { parts: [], regional: 0 },
    ).parts;
  };

const clusters = clustersOf('definition');

/**
 * Les marques que les vecteurs emploient, chacune déjà de la même catégorie dans Unicode 3.2 (relevé par
 * `unicodedata.ucd_3_2_0`) : la catégorie M se lit dans les tables de la plateforme, et la règle 1 promet des
 * vecteurs que toutes les plateformes visées lisent pareil. Un vecteur qui apporte une marque l'ajoute ici.
 */
const SETTLED_MARKS = new Set([...'\u0301\u05b8\u05b9\u05c1\u064b\u064c\u064e\u064f\u07a8\u07ac\u093f\u0947\u094d\u102c\u20e3\ufe0f']);

type Placement = Pick<StickerTextLayout, 'fontSize' | 'lines' | 'truncated'>;

/**
 * Une LECTURE du README : la définition elle-même, ou une lecture de travers qu'un miroir pourrait faire et
 * que les vecteurs doivent faire tomber (#23144). Chaque écart porte le numéro de la règle qu'il lit mal.
 */
type Reading = {
  /** Règles 1 et 5 : un mot se coupe entre deux grappes, ou entre deux points de code. */
  readonly cuts: 'clusters' | 'code-points';
  /** Règle 5 : coupe libre entre deux grappes idéographiques, nulle part, dès qu'un côté l'est, ou entre deux pleins carrés. */
  readonly freeCuts: 'ideographic' | 'none' | 'either' | 'full-width';
  /** Règle 7 : deux tours, la plus grande taille en un seul tour des mots coupés, ou le seul tour des mots entiers. */
  readonly rounds: 'two' | 'one' | 'whole-only';
  /** Règle 5 : un morceau est le plus long début qui tienne SEUL sur une ligne, ou ce qui remplit la fin de la ligne en cours. */
  readonly pieces: 'alone' | 'fill-the-line';
  /** Règle 5 : le premier morceau d'un mot coupé rejoint la ligne en cours quand elle le loge, ou ouvre toujours une ligne. */
  readonly pieceJoins: boolean;
  /** Règle 5 : un mot rejoint la ligne du dernier morceau qui le précède quand elle le loge, ou ouvre toujours une ligne. */
  readonly wordJoinsPiece: boolean;
  /** Règle 6 : l'interligne se calcule en double précision, ou en simple (`taille * 1.2f` de Kotlin ou de Swift). */
  readonly lineHeight: 'double' | 'float32';
  /** Règle 7 : la borne facultative — aucune, sur les chasses des seuls mots (celle que la règle permet), ou espaces compris. */
  readonly bound: 'none' | 'words' | 'with-spaces';
  /** Règle 8 : le raccourci retire une grappe à la fois, ou un point de code. */
  readonly truncation: 'clusters' | 'code-points';
  /** Règle 8 : le début gardé perd ses espaces de queue avant « … », ou les garde. */
  readonly trimsBeforeEllipsis: boolean;
};

const DEFINITION: Reading = {
  cuts: 'clusters',
  freeCuts: 'ideographic',
  rounds: 'two',
  pieces: 'alone',
  pieceJoins: true,
  wordJoinsPiece: true,
  lineHeight: 'double',
  bound: 'none',
  truncation: 'clusters',
  trimsBeforeEllipsis: true,
};

/** Une ligne en cours de pose, et ce qu'elle porte en dernier : un mot entier ou un morceau d'un mot coupé. */
type PendingLine = { readonly text: string; readonly endsWithPiece: boolean };

/** Le tour des mots entiers, où un mot ne se coupe qu'entre ses segments, puis celui des mots coupés, entre ses grappes. */
type Round = 'whole' | 'cut';

/**
 * La définition du README écrite au plus court, chaînes remesurées à chaque essai : l'oracle de la loi, qui la
 * calcule sans rien recompter. Une autre lecture que `DEFINITION` la lit de travers, comme un miroir le pourrait.
 */
const readingOf = (reading: Reading) => {
  const glyphAdvance = (char: string, font: string | undefined): number => expectedFontAdvance(char.codePointAt(0) ?? 0, font);
  const advancesIn = (value: string, font: string | undefined): number => [...value].reduce((sum, char) => sum + glyphAdvance(char, font), 0);
  const width = (value: string, fontSize: number, zone: Zone): number => advancesIn(value, zone.font) * fontSize * expectedFactor(zone.weight, zone.font);
  const grappes = (value: string): readonly string[] => (reading.cuts === 'code-points' ? [...value] : clusters(value));
  const ideographic = (cluster: string): boolean => {
    const code = cluster.codePointAt(0) ?? 0;
    return reading.freeCuts === 'full-width' ? code >= hex(constants.fullWidthFrom) : inRanges(code, constants.ideographic);
  };
  const freeCut = (left: string, right: string): boolean => {
    if (reading.freeCuts === 'none') return false;
    return reading.freeCuts === 'either' ? ideographic(left) || ideographic(right) : ideographic(left) && ideographic(right);
  };
  const segments = (word: string): readonly string[] =>
    grappes(word).reduce<readonly string[]>((parts, cluster, k, all) => {
      const last = parts[parts.length - 1];
      return last !== undefined && !freeCut(all[k - 1] ?? '', cluster) ? [...parts.slice(0, -1), last + cluster] : [...parts, cluster];
    }, []);
  const unitsOf = (round: Round) => (word: string): readonly string[] => (round === 'whole' ? segments(word) : grappes(word));
  const piecesAlone = (units: readonly string[], fits: (s: string) => boolean): readonly string[] =>
    units.reduce<readonly string[]>((parts, unit) => {
      const last = parts[parts.length - 1];
      return last !== undefined && fits(last + unit) ? [...parts.slice(0, -1), last + unit] : [...parts, unit];
    }, []);
  const joined = (lines: readonly PendingLine[], part: string, endsWithPiece: boolean, mayJoin: boolean, fits: (s: string) => boolean): readonly PendingLine[] => {
    const last = lines[lines.length - 1];
    return last !== undefined && mayJoin && fits(`${last.text} ${part}`)
      ? [...lines.slice(0, -1), { text: `${last.text} ${part}`, endsWithPiece }]
      : [...lines, { text: part, endsWithPiece }];
  };
  const fillTheLine = (lines: readonly PendingLine[], units: readonly string[], fits: (s: string) => boolean): readonly PendingLine[] =>
    units.reduce<readonly PendingLine[]>((pending, unit, i) => {
      const last = pending[pending.length - 1];
      const longer = last === undefined ? unit : i === 0 ? `${last.text} ${unit}` : `${last.text}${unit}`;
      return last !== undefined && fits(longer) ? [...pending.slice(0, -1), { text: longer, endsWithPiece: true }] : [...pending, { text: unit, endsWithPiece: true }];
    }, lines);
  const wrap = (value: string, fits: (s: string) => boolean, units: (word: string) => readonly string[]): readonly string[] =>
    value
      .split(/\s+/)
      .filter((word) => word !== '')
      .reduce<readonly PendingLine[]>((lines, word) => {
        const afterPiece = lines[lines.length - 1]?.endsWithPiece === true;
        const mayFollow = reading.wordJoinsPiece || !afterPiece;
        if (fits(word)) return joined(lines, word, false, mayFollow, fits);
        if (reading.pieces === 'fill-the-line') return fillTheLine(lines, units(word), fits);
        return piecesAlone(units(word), fits).reduce<readonly PendingLine[]>(
          (pending, piece, k) => joined(pending, piece, true, k > 0 || (reading.pieceJoins && mayFollow), fits),
          lines,
        );
      }, [])
      .map((line) => line.text);
  const rounds: readonly Round[] = { two: ['whole', 'cut'] as const, one: ['cut'] as const, 'whole-only': ['whole'] as const }[reading.rounds];
  const fit = (value: string, zone: Zone): Omit<Placement, 'truncated'> | null => {
    const words = value.trim().split(/\s+/).filter((word) => word !== '');
    const advances = (part: string): number => advancesIn(part, zone.font);
    const total = reading.bound === 'with-spaces' ? advances(words.join(' ')) : words.reduce((sum, word) => sum + advances(word), 0);
    const widest = Math.max(0, ...words.flatMap((word) => [...word].map((char) => glyphAdvance(char, zone.font))));
    const sizes = Array.from({ length: zone.maxFontSize - zone.minFontSize + 1 }, (_, i) => zone.maxFontSize - i);
    const f32 = Math.fround;
    const rows = (fontSize: number): number =>
      reading.lineHeight === 'float32'
        ? f32(f32(zone.box.height) / f32(f32(fontSize) * f32(constants.lineHeight)))
        : zone.box.height / (fontSize * constants.lineHeight);
    const placedAt = (round: Round, fontSize: number): Omit<Placement, 'truncated'> | null => {
      const room = Math.min(zone.maxLines, Math.floor(rows(fontSize)));
      const fits = (s: string): boolean => width(s, fontSize, zone) <= zone.box.width;
      const scaled = (sum: number): number => sum * fontSize * expectedFactor(zone.weight, zone.font);
      const discarded =
        reading.bound !== 'none' && words.length > 0 && fontSize >= 0 && (scaled(widest) > zone.box.width || scaled(total) > room * zone.box.width * (1 + 1e-6));
      const lines = room < 1 || discarded ? [] : wrap(value.trim(), fits, unitsOf(round));
      return room >= 1 && !discarded && lines.length <= room && lines.every(fits) ? { fontSize, lines } : null;
    };
    return rounds.flatMap((round) => sizes.map((fontSize) => ({ round, fontSize }))).reduce<Omit<Placement, 'truncated'> | null>(
      (found, { round, fontSize }) => found ?? placedAt(round, fontSize),
      null,
    );
  };
  const layout = (value: string, zone: Zone): Placement => {
    const placed = fit(value, zone);
    if (placed !== null) return { ...placed, truncated: false };
    const parts = reading.truncation === 'code-points' ? [...value.trim()] : clusters(value.trim());
    const kept = (length: number): string => (reading.trimsBeforeEllipsis ? parts.slice(0, length).join('').trimEnd() : parts.slice(0, length).join(''));
    const shortened = Array.from({ length: Math.max(0, parts.length - 1) }, (_, i) => parts.length - 1 - i).reduce<Omit<Placement, 'truncated'> | null>(
      (found, length) => found ?? fit(`${kept(length)}${constants.ellipsis}`, zone),
      null,
    );
    return shortened ? { ...shortened, truncated: true } : { fontSize: zone.minFontSize, lines: [], truncated: true };
  };
  return { fit, layout };
};

const definition = readingOf(DEFINITION);

/** Un tirage au sort reproductible (mulberry32) : le même germe rend les mêmes cas sur tous les postes. */
const randomFrom = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    const t = Math.imul(state ^ (state >>> 15), 1 | state);
    const u = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((u ^ (u >>> 14)) >>> 0) / 4294967296;
  };
};

const SAMPLE_GLYPHS: readonly (readonly string[])[] = [
  [...'abcdefghijklmnopqrstuvwxyzéàç'],
  [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'],
  [...`il.,:;|!'’ı`, ...'MWmw@%&', ...'0123456789'],
  [...'おめでとう誕生日快乐생일축하'],
  [...'مرحباعيدسعيدشكراשלוםעולםتولد'],
  ['❤\ufe0f', '👨\u200d👩\u200d👧', '👍🏽', '🇫🇷', '🇩🇪', '\u{1f1eb}', '🎉', '\u0301', '\u064e', '\u094d', '\u093f', 'ำ', '\u1100\u1161\u11a8', '\u1161', '1\ufe0f\u20e3', '\u0600', '\u200c', '\u200d', '\u200f', '\u2067', '\u2069', '\u0085', '\u200b', '！', '𝐁'],
  [' ', ' ', ' ', '  ', '\t', '\n', '\u00a0', '\u3000', '\ufeff', '\u2003'],
];

const sampleCases = (seed: number, count: number): readonly { readonly text: string; readonly zone: Zone }[] => {
  const random = randomFrom(seed);
  const int = (min: number, max: number): number => min + Math.floor(random() * (max - min + 1));
  const pick = <T,>(values: readonly T[]): T => {
    const value = values[Math.floor(random() * values.length)];
    if (value === undefined) throw new Error('tirage dans une liste vide');
    return value;
  };
  const soup = (): string => Array.from({ length: int(0, 30) }, () => pick(pick(SAMPLE_GLYPHS))).join('');
  const sentence = (): string => {
    const words = Array.from({ length: int(1, 8) }, () => Array.from({ length: int(1, 9) }, () => pick(pick(SAMPLE_GLYPHS.slice(0, 5)))).join(''));
    return [...words.join(' ')].slice(0, 60).join('');
  };
  const text = (): string => (random() < 0.5 ? sentence() : soup());
  const contractZone = (): Zone => {
    const maxFontSize = int(14, 96);
    const minFontSize = random() < 0.05 ? maxFontSize + 1 : int(14, maxFontSize);
    return { box: { x: 0, y: 0, width: int(32, 512), height: int(32, 512) }, maxLines: int(1, 3), minFontSize, maxFontSize, weight: pick(STICKER_TEXT_WEIGHTS) };
  };
  const forgedZone = (): Zone => ({
    box: { x: 0, y: 0, width: pick([-20, -3.7, -1, 0, 1, 7]), height: pick([-500, -20, 0, 9, Number.NaN]) },
    maxLines: pick([0, 1, 4, Number.NaN]),
    minFontSize: int(-40, 0),
    maxFontSize: int(-2, 12),
    weight: pick(STICKER_TEXT_WEIGHTS),
  });
  return Array.from({ length: count }, () => ({ text: text(), zone: random() < 0.8 ? contractZone() : forgedZone() }));
};

/** Les mêmes tirages, chacun dans une police de zone, une police inconnue ou aucune (#23530). */
const FONT_PICKS: readonly (string | undefined)[] = [...Object.keys(constants.zoneFonts), 'comic-sans', undefined];
const inFonts = (cases: readonly { readonly text: string; readonly zone: Zone }[]): readonly { readonly text: string; readonly zone: Zone }[] =>
  cases.map(({ text, zone }, i) => {
    const font = FONT_PICKS[i % FONT_PICKS.length];
    return { text, zone: font === undefined ? zone : { ...zone, font } };
  });

/** Les zones forgées où un raccourci de calcul se tromperait : texte vide sur une largeur négative, tailles et hauteur négatives, hauteur inconnue. */
const FORGED_EDGES: readonly { readonly text: string; readonly zone: Zone }[] = [
  { text: '', zone: { box: { x: 0, y: 0, width: -1, height: 100 }, maxLines: 2, minFontSize: 14, maxFontSize: 20, weight: 'regular' } },
  { text: 'ab cd', zone: { box: { x: 0, y: 0, width: -1, height: -20 }, maxLines: 3, minFontSize: -3, maxFontSize: 2, weight: 'regular' } },
  { text: 'Léa', zone: { box: { x: 0, y: 0, width: 100, height: Number.NaN }, maxLines: 1, minFontSize: 14, maxFontSize: 20, weight: 'bold' } },
  { text: '', zone: { box: { x: 0, y: 0, width: 100, height: Number.NaN }, maxLines: 1, minFontSize: 14, maxFontSize: 20, weight: 'black' } },
];

describe('la mise en page d’une zone de texte de sticker, rejouée à l’identique par les trois plateformes (#23141)', () => {
  it.each(vectors.layouts.map((v) => [v._label, v] as const))('mise en page : %s', (_label, v) => {
    expect(layoutStickerText(v.text, v.zone)).toEqual(v.expected);
    expect(fitStickerText(v.text, v.zone)).toEqual(v.expected.truncated ? null : v.expected);
  });

  it.each(vectors.clusters.map((v) => [v._label, v] as const))('grappes : %s', (_label, v) => {
    expect(stickerTextClusters(v.text)).toEqual(v.expected);
  });

  it.each(vectors.directions.map((v) => [v._label, v] as const))('sens : %s', (_label, v) => {
    expect(stickerTextDirection(v.text)).toBe(v.expected);
  });

  it('les vecteurs couvrent le latin, le CJK, l’arabe, l’hébreu, les emojis, les deux bouts de la taille et le raccourci', () => {
    const scripts = [/[A-Za-z]/u, /\p{Script=Han}/u, /\p{Script=Arabic}/u, /\p{Script=Hebrew}/u, /\p{Extended_Pictographic}/u];
    scripts.forEach((script) => expect(vectors.layouts.some((v) => script.test(v.text))).toBe(true));
    expect(vectors.layouts.some((v) => v.expected.direction === 'rtl' && v.expected.lines.length > 1)).toBe(true);
    expect(vectors.layouts.some((v) => !v.expected.truncated && v.expected.fontSize === v.zone.maxFontSize)).toBe(true);
    expect(vectors.layouts.some((v) => !v.expected.truncated && v.expected.fontSize === v.zone.minFontSize)).toBe(true);
    expect(vectors.layouts.some((v) => v.expected.truncated && v.expected.lines.some((line) => line.endsWith(constants.ellipsis)))).toBe(true);
  });

  it('les vecteurs posent des zones à police connue, à police inconnue, et une police qui ne dessine pas leur écriture (#23530)', () => {
    expect(vectors.layouts.filter((v) => v.zone.font !== undefined && knownFont(v.zone.font) !== undefined).length).toBeGreaterThanOrEqual(5);
    expect(vectors.layouts.some((v) => v.zone.font !== undefined && knownFont(v.zone.font) === undefined)).toBe(true);
    expect(vectors.layouts.some((v) => knownFont(v.zone.font) !== undefined && v.expected.direction === 'rtl')).toBe(true);
  });
});

/**
 * Le plafond du balayage couvre le facteur MESURÉ de la CI, jamais le temps du
 * poste. L'oracle cherche son plus long début qui tienne en essayant chaque
 * longueur, de la plus grande à la plus petite : un coût irréductible sans le
 * rendre malin — et c'est sa naïveté qui le rend digne de foi, puisque c'est
 * LUI qui dit ce que le code de production doit rendre. Mesuré le 2026-12-14
 * sur les 1 004 tirages, dont 575 tronquent : oracle 10,5 s, code de production
 * 0,26 s — le témoin ne mesure donc pas la lenteur d'une feature, il paie sa
 * propre référence. Le `--coverage` seul le porte à 16,6 s (facteur 1,53), et la
 * CONTENTION fait le reste : le fichier entier y prend 86 s sous `test:coverage`
 * contre 22,9 s ici, soit un facteur 3,8 en tout (v8 + workers parallèles) ⇒
 * ≈ 40 s attendues là-bas. Un plafond de 30 s n'avait donc AUCUNE marge, et le
 * rouge qu'il rendait ne disait rien du dépôt (run 49296560108, #23960).
 */
const ORACLE_SWEEP_TIMEOUT_MS = 120_000;

describe('la loi, qui mesure chaque mot une fois, rend exactement sa définition (#23144)', () => {
  it('sur six cents textes et zones tirés au sort, et sur les zones forgées hors du contrat', () => {
    const wrong = [...FORGED_EDGES, ...sampleCases(23144, 600), ...inFonts(sampleCases(23530, 400))].filter(({ text, zone }) => {
      const expected = { ...definition.layout(text, zone), direction: stickerTextDirection(text) };
      return (
        !isDeepStrictEqual(layoutStickerText(text, zone), expected) ||
        !isDeepStrictEqual(fitStickerText(text, zone), expected.truncated ? null : expected)
      );
    });
    expect(wrong).toEqual([]);
  }, ORACLE_SWEEP_TIMEOUT_MS);

  it('l’oracle tient les vecteurs calculés à part', () => {
    vectors.layouts.forEach((v) => expect({ ...definition.layout(v.text, v.zone), direction: v.expected.direction }).toEqual(v.expected));
    vectors.clusters.forEach((v) => expect(clusters(v.text)).toEqual(v.expected));
  });
});

/**
 * Un miroir suit le README « à la lettre », et les vecteurs sont ce qui le prouve. Chaque lecture de travers
 * qu'une phrase du README a laissée possible doit donc faire tomber au moins un vecteur ; sinon un miroir qui
 * la suit rend tous les vecteurs et diverge en silence sur des textes ordinaires. La borne que la règle 7
 * permet, elle, n'en fait tomber aucun.
 */
describe('les vecteurs départagent la définition des lectures que le README interdit (#23144)', () => {
  const MISREADINGS: readonly (readonly [string, Reading])[] = [
    ['règle 5 : un mot se coupe entre deux points de code', { ...DEFINITION, cuts: 'code-points' }],
    ['règle 5 : un mot ne se coupe librement nulle part, idéogrammes compris', { ...DEFINITION, freeCuts: 'none' }],
    ['règle 5 : un mot se coupe librement dès qu’un côté est idéographique', { ...DEFINITION, freeCuts: 'either' }],
    ['règle 5 : un mot se coupe librement entre deux pleins carrés (U+2E80 et au-delà)', { ...DEFINITION, freeCuts: 'full-width' }],
    ['règle 7 : la plus grande taille gagne en un seul tour, mots coupés', { ...DEFINITION, rounds: 'one' }],
    ['règle 7 : le tour des mots coupés manque', { ...DEFINITION, rounds: 'whole-only' }],
    ['règle 5 : un mot trop long remplit d’abord la fin de la ligne en cours', { ...DEFINITION, pieces: 'fill-the-line' }],
    ['règle 5 : le premier morceau d’un mot coupé ouvre toujours une ligne', { ...DEFINITION, pieceJoins: false }],
    ['règle 5 : un mot n’entre jamais sur la ligne du dernier morceau qui le précède', { ...DEFINITION, wordJoinsPiece: false }],
    ['règle 6 : l’interligne se calcule en simple précision (taille × 1,2f)', { ...DEFINITION, lineHeight: 'float32' }],
    ['règle 7 : la borne de longueur compte les espaces', { ...DEFINITION, bound: 'with-spaces' }],
    ['règle 8 : le raccourci retire un point de code à la fois', { ...DEFINITION, truncation: 'code-points' }],
    ['règle 8 : le début gardé garde ses espaces de queue avant « … »', { ...DEFINITION, trimsBeforeEllipsis: false }],
  ];
  const fallen = (reading: Reading): readonly string[] => {
    const read = readingOf(reading);
    return vectors.layouts
      .filter((v) => !isDeepStrictEqual({ ...read.layout(v.text, v.zone), direction: v.expected.direction }, v.expected))
      .map((v) => v._label);
  };

  it.each(MISREADINGS)('%s : au moins un vecteur tombe', (_label, reading) => {
    expect(fallen(reading).length).toBeGreaterThan(0);
  });

  it('la borne que la règle 7 permet, sur les chasses des seuls mots et avec sa marge, ne fait tomber aucun vecteur', () => {
    expect(fallen({ ...DEFINITION, bound: 'words' })).toEqual([]);
  });
});

/**
 * La règle 1 a ses lectures de travers : la segmentation en graphèmes que chaque plateforme offre toute
 * faite (`Intl.Segmenter`, `Character` de Swift, `BreakIterator`), qui change avec sa version d'Unicode, et
 * la règle privée de la catégorie Mc et Me, d'une de ses deux tables ou des paires de drapeaux. Chacune doit
 * faire tomber au moins un vecteur de grappes, la définition aucun.
 */
describe('les vecteurs de grappes départagent la définition des lectures que la règle 1 interdit (#23144)', () => {
  const CLUSTER_MISREADINGS: readonly (readonly [string, ClusterReading])[] = [
    ['règle 1 : la segmentation en graphèmes de la plateforme', 'platform'],
    ['règle 1 : seule la catégorie Mn prolonge une grappe', 'mn-only'],
    ['règle 1 : les prolongateurs de constants.clusterExtenders sont oubliés', 'no-extenders'],
    ['règle 1 : les liants de constants.clusterJoiners sont oubliés', 'no-joiners'],
    ['règle 1 : deux indicateurs régionaux ne font pas un drapeau', 'no-pairs'],
  ];
  const fallen = (reading: ClusterReading): readonly string[] =>
    vectors.clusters.filter((v) => !isDeepStrictEqual(clustersOf(reading)(v.text), v.expected)).map((v) => v._label);

  it.each(CLUSTER_MISREADINGS)('%s : au moins un vecteur tombe', (_label, reading) => {
    expect(fallen(reading).length).toBeGreaterThan(0);
  });

  it('la définition ne fait tomber aucun vecteur de grappes', () => {
    expect(fallen('definition')).toEqual([]);
  });

  it('les vecteurs n’emploient que des marques que toutes les plateformes visées connaissent', () => {
    const texts = [...vectors.layouts, ...vectors.clusters, ...vectors.directions].map((v) => v.text);
    const marks = texts.flatMap((text) => [...text]).filter((char) => /\p{M}/u.test(char));
    expect(marks.filter((char) => !SETTLED_MARKS.has(char))).toEqual([]);
  });
});

/**
 * La règle 9 a ses lectures de travers, et ce sont celles que chaque plateforme offre toutes faites : la
 * classe bidi d'Unicode (la règle P2/P3, `Character.getDirectionality` d'Android, `NSWritingDirection.natural`
 * d'Apple, `dir="auto"` du web) et la propriété Alphabetic (`Character.isLetter` de Swift). Chacune doit faire
 * tomber au moins un vecteur de sens, la définition aucun.
 */
describe('les vecteurs de sens départagent la définition des lectures que la règle 9 interdit (#23144)', () => {
  type DirectionReading = 'letters' | 'bidi-class' | 'alphabetic';

  /**
   * La classe bidi de chaque caractère des vecteurs de sens, relevée dans l'UCD 17.0 (`unicodedata.bidirectional`) :
   * L décide de gauche à droite, R et AL de droite à gauche, toute autre classe ne décide pas. JavaScript ne
   * lit pas cette classe : un vecteur qui apporte un caractère l'ajoute ici.
   */
  const BIDI = {
    ltr: 'BHabcdefhijlnorstuΓαειतनमस\u{200e}Ⅻ你好🇦🇲',
    rtl: 'ולםקש\u{61c}؟ابحدرسعميܐܠܡܫހވދߏߒߞ\u{200f}ﷺ𞤀𞤣',
    neither: '\u{20}0123459ʹ\u{64b}٣\u{7a8}\u{7ac}\u{947}\u{94d}\u{2066}\u{2067}\u{2068}\u{2069}€\u{feff}🎉😀',
  } as const;
  const ALPHABETIC = /\p{Alphabetic}/u;
  const marks = { ltr: constants.directionMarks.ltr.map(hex), rtl: constants.directionMarks.rtl.map(hex) };
  const opens = constants.isolates.open.map(hex);
  const close = hex(constants.isolates.close);

  const strongBidi = (char: string): StickerTextDirection | null => {
    if ([...BIDI.ltr].includes(char)) return 'ltr';
    return [...BIDI.rtl].includes(char) ? 'rtl' : null;
  };

  const directionOf = (reading: DirectionReading) => (text: string): StickerTextDirection => {
    const decides = (char: string): StickerTextDirection | null => {
      const code = char.codePointAt(0) ?? 0;
      if (marks.ltr.includes(code)) return 'ltr';
      if (marks.rtl.includes(code)) return 'rtl';
      if (reading === 'bidi-class') return strongBidi(char);
      return (reading === 'alphabetic' ? ALPHABETIC : LETTER).test(char) ? (inRtlRange(code) ? 'rtl' : 'ltr') : null;
    };
    const walked = [...text].reduce<{ readonly depth: number; readonly found: StickerTextDirection | null }>(
      (state, char) => {
        const code = char.codePointAt(0) ?? 0;
        if (state.found !== null) return state;
        if (opens.includes(code)) return { ...state, depth: state.depth + 1 };
        if (code === close) return { ...state, depth: Math.max(0, state.depth - 1) };
        return state.depth > 0 ? state : { ...state, found: decides(char) };
      },
      { depth: 0, found: null },
    );
    return walked.found ?? 'ltr';
  };

  const fallen = (reading: DirectionReading): readonly string[] =>
    vectors.directions.filter((v) => directionOf(reading)(v.text) !== v.expected).map((v) => v._label);

  const DIRECTION_MISREADINGS: readonly (readonly [string, DirectionReading])[] = [
    ['règle 9 : la classe bidi d’Unicode décide (P2/P3, getDirectionality, .natural, dir="auto")', 'bidi-class'],
    ['règle 9 : une lettre est un caractère Alphabetic (Character.isLetter de Swift)', 'alphabetic'],
  ];

  it('la table des classes bidi nomme chaque caractère des vecteurs de sens', () => {
    const named = new Set([...BIDI.ltr, ...BIDI.rtl, ...BIDI.neither]);
    expect(vectors.directions.flatMap((v) => [...v.text]).filter((char) => !named.has(char))).toEqual([]);
  });

  it.each(DIRECTION_MISREADINGS)('%s : au moins un vecteur tombe', (_label, reading) => {
    expect(fallen(reading).length).toBeGreaterThan(0);
  });

  it('la définition, une lettre de catégorie L ou une marque, hors d’un isolat, ne fait tomber aucun vecteur', () => {
    expect(fallen('letters')).toEqual([]);
  });
});

describe('les tables de la loi sont celles que les miroirs recopient (#23141)', () => {
  it('un glyphe prolonge la grappe qui le précède si et seulement s’il est une marque ou un prolongateur', () => {
    const wrong = everyCodePoint().filter((code) => {
      const char = String.fromCodePoint(code);
      return (stickerTextClusters(`a${char}`).length === 1) !== (/\p{M}/u.test(char) || inRanges(code, constants.clusterExtenders));
    });
    expect(wrong).toEqual([]);
  });

  it('un glyphe lie à sa grappe le glyphe qui le suit si et seulement s’il est un liant', () => {
    const wrong = everyCodePoint().filter((code) => (stickerTextClusters(`${String.fromCodePoint(code)}a`).length === 1) !== inRanges(code, constants.clusterJoiners));
    expect(wrong).toEqual([]);
  });

  it('deux indicateurs régionaux font un drapeau, un troisième en commence un autre', () => {
    const regional = Array.from({ length: 26 }, (_, i) => String.fromCodePoint(0x1f1e6 + i));
    regional.forEach((first) =>
      regional.forEach((second) => {
        expect(stickerTextClusters(`${first}${second}`)).toEqual([`${first}${second}`]);
        expect(stickerTextClusters(`${first}${second}${first}`)).toEqual([`${first}${second}`, first]);
      }),
    );
  });

  it('un mot se coupe librement entre deux grappes si et seulement si chacune commence par un glyphe idéographique', () => {
    const wrong = everyCodePoint().filter((code) => {
      const char = String.fromCodePoint(code);
      const twoClusters = stickerTextClusters(`${char}${char}`).length === 2;
      return (stickerTextSegments(`${char}${char}`).length === 2) !== (twoClusters && inRanges(code, constants.ideographic));
    });
    expect(wrong).toEqual([]);
  });

  it('l’interligne et les facteurs de poids', () => {
    expect(STICKER_LINE_HEIGHT).toBe(constants.lineHeight);
    expect([...STICKER_TEXT_WEIGHTS].sort()).toEqual(Object.keys(constants.weights).sort());
    STICKER_TEXT_WEIGHTS.forEach((weight) => expect(stickerTextWidth('a', 10, weight)).toBe(constants.advances.other * 10 * constants.weights[weight]));
  });

  it('la chasse de chaque point de code', () => {
    const wrong = everyCodePoint().filter((code) => stickerGlyphAdvance(String.fromCodePoint(code)) !== expectedAdvance(code));
    expect(wrong).toEqual([]);
  });

  it('les polices de zone sont celles de la table des vecteurs (#23530)', () => {
    expect(STICKER_ZONE_FONTS).toEqual(constants.zoneFonts);
  });

  it('la classe de chaque point de code dans une police de zone', () => {
    const wrong = everyCodePoint().filter((code) => stickerZoneGlyphClass(String.fromCodePoint(code)) !== expectedZoneClass(code));
    expect(wrong).toEqual([]);
  });

  it('la chasse de chaque point de code jusqu’aux pleins carrés, dans chaque police de zone et dans une inconnue', () => {
    const codes = everyCodePoint().filter((code) => code <= hex(constants.fullWidthFrom));
    const wrong = [...Object.keys(constants.zoneFonts), 'comic-sans', 'constructor'].flatMap((font) =>
      codes.filter((code) => stickerGlyphAdvance(String.fromCodePoint(code), font) !== expectedFontAdvance(code, font)).map((code) => `${font} ${code.toString(16)}`),
    );
    expect(wrong).toEqual([]);
  });

  it('dans une police de zone, la largeur ne porte aucun facteur de poids', () => {
    STICKER_TEXT_WEIGHTS.forEach((weight) => expect(stickerTextWidth('a', 10, weight, 'bungee')).toBe(constants.zoneFonts['bungee']!.advances.small * 10));
  });

  it('les espaces sont exactement le \\s de JavaScript, et ce sont eux qui séparent les mots', () => {
    const spaces = constants.spaces.map(hex);
    const wrong = everyCodePoint().filter((code) => /\s/u.test(String.fromCodePoint(code)) !== spaces.includes(code));
    expect(wrong).toEqual([]);
    const wide: Zone = { box: { x: 0, y: 0, width: 512, height: 512 }, maxLines: 1, minFontSize: 14, maxFontSize: 14, weight: 'regular' };
    constants.spaces.forEach((space) => expect(layoutStickerText(`a${glyph(space)}b`, wide).lines).toEqual(['a b']));
    ['0085', '180e', '200b'].forEach((code) => expect(layoutStickerText(`a${glyph(code)}b`, wide).lines).toEqual([`a${glyph(code)}b`]));
  });

  it('une lettre est de droite à gauche si et seulement si elle tombe dans une plage de droite à gauche', () => {
    const wrong = everyCodePoint().filter((code) => {
      const char = String.fromCodePoint(code);
      return LETTER.test(char) && stickerTextDirection(char) !== (inRtlRange(code) ? 'rtl' : 'ltr');
    });
    expect(wrong).toEqual([]);
  });

  it('hors des lettres, des marques et des isolats, aucun caractère ne décide du sens', () => {
    const deciding = new Set([...constants.directionMarks.ltr, ...constants.directionMarks.rtl, ...constants.isolates.open].map(hex));
    const wrong = everyCodePoint().filter((code) => {
      const char = String.fromCodePoint(code);
      if (LETTER.test(char) || deciding.has(code)) return false;
      return stickerTextDirection(`${char}a`) !== 'ltr' || stickerTextDirection(`${char}${ALEPH}`) !== 'rtl';
    });
    expect(wrong).toEqual([]);
  });

  it('les marques décident avant toute lettre, et un isolat cache ce qu’il enferme', () => {
    constants.directionMarks.ltr.forEach((mark) => expect(stickerTextDirection(`${glyph(mark)}${ALEPH}`)).toBe('ltr'));
    constants.directionMarks.rtl.forEach((mark) => expect(stickerTextDirection(`${glyph(mark)}a`)).toBe('rtl'));
    constants.isolates.open.forEach((open) => {
      expect(stickerTextDirection(`${glyph(open)}${ALEPH}${glyph(constants.isolates.close)}a`)).toBe('ltr');
      expect(stickerTextDirection(`${glyph(open)}a${glyph(constants.isolates.close)}${ALEPH}`)).toBe('rtl');
    });
  });
});

/**
 * La passerelle valide un manifeste en synchrone, deux mises en page par zone :
 * à 1 000 Instants de trois zones, six mille. Les témoins sont RELATIFS, comme
 * celui de l'ouverture E2EE (#19241) : une borne en millisecondes mesurerait la
 * machine. Deux calculs s'alternent, au meilleur de sept, et leur rapport se
 * borne entre les deux régimes mesurés. La loi bat sa définition, qui remesure
 * chaque essai, d'un facteur vingt-cinq à soixante-cinq selon le moteur : la
 * borne est cinq. Un texte qui ne tient à aucune taille coûte trois à quatre
 * fois plus sur quatre-vingt-trois tailles que sur une, soixante fois sans la
 * borne de longueur : la borne est quinze.
 */
describe('valider 1 000 Instants à trois zones ne retient pas la passerelle (#23144)', () => {
  const black = (width: number, height: number): Zone => ({ box: { x: 0, y: 0, width, height }, maxLines: 3, minFontSize: 14, maxFontSize: 96, weight: 'black' });
  const costly: readonly { readonly text: string; readonly zone: Zone }[] = [
    { text: 'M'.repeat(60), zone: black(104, 116) },
    { text: 'M'.repeat(60), zone: black(512, 170) },
    { text: 'i '.repeat(30).trim(), zone: black(512, 170) },
    { text: 'M'.repeat(60), zone: black(32, 512) },
  ];
  const elapsed = (run: () => void): number => {
    const start = performance.now();
    run();
    return performance.now() - start;
  };
  const repeated = (times: number, run: () => void) => (): void => Array.from({ length: times }).forEach(run);
  const ratioOf = (slower: () => void, faster: () => void): number => {
    slower();
    faster();
    const samples = Array.from({ length: 7 }, () => ({ slower: elapsed(slower), faster: elapsed(faster) }));
    return Math.min(...samples.map((sample) => sample.slower)) / Math.min(...samples.map((sample) => sample.faster));
  };

  it('la loi met en page les textes les plus coûteux au moins cinq fois plus vite que sa définition', () => {
    const naive = repeated(5, () => costly.forEach(({ text, zone }) => definition.fit(text, zone)));
    const law = repeated(5, () => costly.forEach(({ text, zone }) => fitStickerText(text, zone)));
    expect(ratioOf(naive, law)).toBeGreaterThan(5);
  }, 30_000);

  it('un texte qui ne tient à aucune taille ne coûte guère plus sur quatre-vingt-trois tailles que sur une', () => {
    const text = 'M'.repeat(60);
    const everySize = black(104, 116);
    const oneSize: Zone = { ...everySize, minFontSize: everySize.maxFontSize };
    expect(fitStickerText(text, everySize)).toBeNull();
    expect(ratioOf(repeated(200, () => fitStickerText(text, everySize)), repeated(200, () => fitStickerText(text, oneSize)))).toBeLessThan(15);
  }, 30_000);

  it('1 000 Instants à trois zones, chacune éprouvée par son texte le plus long, sont admis', () => {
    const zone = (slot: string, y: number) => ({ slot, label: 'Texte', box: { x: 0, y, width: 512, height: 170 }, defaultText: 'Joyeux anniversaire', maxLength: 60, maxLines: 3, minFontSize: 14, maxFontSize: 96 });
    const manifest = {
      slug: 'voeux-du-jour',
      name: 'Vœux du jour',
      description: 'Des vœux à écrire soi-même.',
      author: 'Studio Minou',
      items: Array.from({ length: 1000 }, (_, i) => ({ key: `voeu-${i}`, title: `Vœu ${i}`, emoji: '🎉', kind: 'instant', asset: `voeu-${i}.webp`, zones: [zone('haut', 0), zone('milieu', 171), zone('bas', 342)] })),
    };
    expect(validateStickerPackManifest(manifest).ok).toBe(true);
  });
});

describe('un pack porte jusqu’à 1 000 items, Meeshy comme les tiers (#23144)', () => {
  const pack = (count: number) => ({
    slug: 'chats-de-paris',
    name: 'Chats de Paris',
    description: 'Des chats qui flânent sur les quais.',
    author: 'Studio Minou',
    items: Array.from({ length: count }, (_, i) => ({ key: `chat-${i}`, title: `Chat ${i}`, emoji: '🐱', kind: 'static', asset: `chat-${i}.webp` })),
  });

  it('le plafond est le même pour tous : 1 000', () => {
    expect(STICKER_PACK_LIMITS.maxItems).toBe(1000);
  });

  it('985 items, le compte du dossier « fait main », sont admis', () => {
    expect(validateStickerPackManifest(pack(985)).ok).toBe(true);
  });

  it('1 000 items sont admis', () => {
    expect(validateStickerPackManifest(pack(1000)).ok).toBe(true);
  });

  it('1 001 items sont refusés, et le refus nomme la liste', () => {
    expect(validateStickerPackManifest(pack(1001))).toEqual({ ok: false, problems: [{ path: 'items', code: 'invalid' }] });
  });
});
