import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';

import {
  STICKER_LINE_HEIGHT,
  STICKER_PACK_LIMITS,
  STICKER_TEXT_WEIGHTS,
  fitStickerText,
  layoutStickerText,
  stickerGlyphAdvance,
  stickerTextDirection,
  stickerTextWidth,
  validateStickerPackManifest,
} from '../types/sticker-pack';
import type { StickerTextDirection, StickerTextLayout, StickerTextWeight, StickerTextZone } from '../types/sticker-pack';

type Zone = Pick<StickerTextZone, 'box' | 'maxLines' | 'minFontSize' | 'maxFontSize' | 'weight'>;
type LayoutVector = { readonly _label: string; readonly text: string; readonly zone: Zone; readonly expected: StickerTextLayout };
type DirectionVector = { readonly _label: string; readonly text: string; readonly expected: StickerTextDirection };
type Constants = {
  readonly lineHeight: number;
  readonly ellipsis: string;
  readonly weights: Readonly<Record<StickerTextWeight, number>>;
  readonly advances: { readonly space: number; readonly narrow: number; readonly wide: number; readonly fullWidth: number; readonly capital: number; readonly other: number };
  readonly fullWidthFrom: string;
  readonly narrow: readonly string[];
  readonly wide: readonly string[];
  readonly spaces: readonly string[];
  readonly rtlRanges: readonly (readonly [string, string])[];
  readonly directionMarks: { readonly ltr: readonly string[]; readonly rtl: readonly string[] };
  readonly isolates: { readonly open: readonly string[]; readonly close: string };
};

const vectors = JSON.parse(
  readFileSync(new URL('../fixtures/sticker-text-layout/sticker-text-layout.vectors.json', import.meta.url), 'utf8'),
) as { readonly constants: Constants; readonly layouts: readonly LayoutVector[]; readonly directions: readonly DirectionVector[] };

const { constants } = vectors;
const hex = (value: string): number => Number.parseInt(value, 16);
const glyph = (value: string): string => String.fromCodePoint(hex(value));
const LAST_CODE_POINT = 0x10ffff;
const isSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdfff;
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

const inRtlRange = (code: number): boolean => constants.rtlRanges.some(([from, to]) => code >= hex(from) && code <= hex(to));
const LETTER = /\p{L}/u;
const ALEPH = 'א';

type Placement = Pick<StickerTextLayout, 'fontSize' | 'lines' | 'truncated'>;

/**
 * Une LECTURE du README : la définition elle-même, ou une lecture de travers qu'un miroir pourrait faire et
 * que les vecteurs doivent faire tomber (#23144). Chaque écart porte le numéro de la règle qu'il lit mal.
 */
type Reading = {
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
  /** Règle 8 : le début gardé perd ses espaces de queue avant « … », ou les garde. */
  readonly trimsBeforeEllipsis: boolean;
};

const DEFINITION: Reading = { pieces: 'alone', pieceJoins: true, wordJoinsPiece: true, lineHeight: 'double', bound: 'none', trimsBeforeEllipsis: true };

/** Une ligne en cours de pose, et ce qu'elle porte en dernier : un mot entier ou un morceau d'un mot coupé. */
type PendingLine = { readonly text: string; readonly endsWithPiece: boolean };

/**
 * La définition du README écrite au plus court, chaînes remesurées à chaque essai : l'oracle de la loi, qui la
 * calcule sans rien recompter. Une autre lecture que `DEFINITION` la lit de travers, comme un miroir le pourrait.
 */
const readingOf = (reading: Reading) => {
  const advances = (value: string): number => [...value].reduce((sum, char) => sum + stickerGlyphAdvance(char), 0);
  const width = (value: string, fontSize: number, weight: StickerTextWeight): number => advances(value) * fontSize * constants.weights[weight];
  const piecesAlone = (word: string, fits: (s: string) => boolean): readonly string[] =>
    [...word].reduce<readonly string[]>((parts, char) => {
      const last = parts[parts.length - 1];
      return last !== undefined && fits(last + char) ? [...parts.slice(0, -1), last + char] : [...parts, char];
    }, []);
  const joined = (lines: readonly PendingLine[], part: string, endsWithPiece: boolean, mayJoin: boolean, fits: (s: string) => boolean): readonly PendingLine[] => {
    const last = lines[lines.length - 1];
    return last !== undefined && mayJoin && fits(`${last.text} ${part}`)
      ? [...lines.slice(0, -1), { text: `${last.text} ${part}`, endsWithPiece }]
      : [...lines, { text: part, endsWithPiece }];
  };
  const fillTheLine = (lines: readonly PendingLine[], word: string, fits: (s: string) => boolean): readonly PendingLine[] =>
    [...word].reduce<readonly PendingLine[]>((pending, char, i) => {
      const last = pending[pending.length - 1];
      const longer = last === undefined ? char : i === 0 ? `${last.text} ${char}` : `${last.text}${char}`;
      return last !== undefined && fits(longer) ? [...pending.slice(0, -1), { text: longer, endsWithPiece: true }] : [...pending, { text: char, endsWithPiece: true }];
    }, lines);
  const wrap = (value: string, fits: (s: string) => boolean): readonly string[] =>
    value
      .split(/\s+/)
      .filter((word) => word !== '')
      .reduce<readonly PendingLine[]>((lines, word) => {
        const afterPiece = lines[lines.length - 1]?.endsWithPiece === true;
        const mayFollow = reading.wordJoinsPiece || !afterPiece;
        if (fits(word)) return joined(lines, word, false, mayFollow, fits);
        if (reading.pieces === 'fill-the-line') return fillTheLine(lines, word, fits);
        return piecesAlone(word, fits).reduce<readonly PendingLine[]>(
          (pending, piece, k) => joined(pending, piece, true, k > 0 || (reading.pieceJoins && mayFollow), fits),
          lines,
        );
      }, [])
      .map((line) => line.text);
  const fit = (value: string, zone: Zone): Omit<Placement, 'truncated'> | null => {
    const words = value.trim().split(/\s+/).filter((word) => word !== '');
    const total = reading.bound === 'with-spaces' ? advances(words.join(' ')) : words.reduce((sum, word) => sum + advances(word), 0);
    const widest = Math.max(0, ...words.flatMap((word) => [...word].map(stickerGlyphAdvance)));
    const sizes = Array.from({ length: zone.maxFontSize - zone.minFontSize + 1 }, (_, i) => zone.maxFontSize - i);
    const f32 = Math.fround;
    const rows = (fontSize: number): number =>
      reading.lineHeight === 'float32'
        ? f32(f32(zone.box.height) / f32(f32(fontSize) * f32(constants.lineHeight)))
        : zone.box.height / (fontSize * constants.lineHeight);
    for (const fontSize of sizes) {
      const room = Math.min(zone.maxLines, Math.floor(rows(fontSize)));
      const fits = (s: string): boolean => width(s, fontSize, zone.weight) <= zone.box.width;
      const scaled = (sum: number): number => sum * fontSize * constants.weights[zone.weight];
      const discarded =
        reading.bound !== 'none' && words.length > 0 && fontSize >= 0 && (scaled(widest) > zone.box.width || scaled(total) > room * zone.box.width * (1 + 1e-6));
      const lines = room < 1 || discarded ? [] : wrap(value.trim(), fits);
      if (room >= 1 && !discarded && lines.length <= room && lines.every(fits)) return { fontSize, lines };
    }
    return null;
  };
  const layout = (value: string, zone: Zone): Placement => {
    const placed = fit(value, zone);
    if (placed !== null) return { ...placed, truncated: false };
    const chars = [...value.trim()];
    const kept = (length: number): string => (reading.trimsBeforeEllipsis ? chars.slice(0, length).join('').trimEnd() : chars.slice(0, length).join(''));
    const shortened = Array.from({ length: Math.max(0, chars.length - 1) }, (_, i) => chars.length - 1 - i)
      .map((length) => fit(`${kept(length)}${constants.ellipsis}`, zone))
      .find((candidate) => candidate !== null);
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
  ['❤\ufe0f', '👨\u200d👩\u200d👧', '👍🏽', '🇫🇷', '🎉', '\u0301', '\u200d', '\u200f', '\u2067', '\u2069', '\u0085', '\u200b'],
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
});

describe('la loi, qui mesure chaque mot une fois, rend exactement sa définition (#23144)', () => {
  it('sur six cents textes et zones tirés au sort, et sur les zones forgées hors du contrat', () => {
    const wrong = [...FORGED_EDGES, ...sampleCases(23144, 600)].filter(({ text, zone }) => {
      const expected = { ...definition.layout(text, zone), direction: stickerTextDirection(text) };
      return (
        !isDeepStrictEqual(layoutStickerText(text, zone), expected) ||
        !isDeepStrictEqual(fitStickerText(text, zone), expected.truncated ? null : expected)
      );
    });
    expect(wrong).toEqual([]);
  }, 30_000);

  it('l’oracle tient les vecteurs calculés à part', () => {
    vectors.layouts.forEach((v) => expect({ ...definition.layout(v.text, v.zone), direction: v.expected.direction }).toEqual(v.expected));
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
    ['règle 5 : un mot trop long remplit d’abord la fin de la ligne en cours', { ...DEFINITION, pieces: 'fill-the-line' }],
    ['règle 5 : le premier morceau d’un mot coupé ouvre toujours une ligne', { ...DEFINITION, pieceJoins: false }],
    ['règle 5 : un mot n’entre jamais sur la ligne du dernier morceau qui le précède', { ...DEFINITION, wordJoinsPiece: false }],
    ['règle 6 : l’interligne se calcule en simple précision (taille × 1,2f)', { ...DEFINITION, lineHeight: 'float32' }],
    ['règle 7 : la borne de longueur compte les espaces', { ...DEFINITION, bound: 'with-spaces' }],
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
  it('l’interligne et les facteurs de poids', () => {
    expect(STICKER_LINE_HEIGHT).toBe(constants.lineHeight);
    expect([...STICKER_TEXT_WEIGHTS].sort()).toEqual(Object.keys(constants.weights).sort());
    STICKER_TEXT_WEIGHTS.forEach((weight) => expect(stickerTextWidth('a', 10, weight)).toBe(constants.advances.other * 10 * constants.weights[weight]));
  });

  it('la chasse de chaque point de code', () => {
    const wrong = everyCodePoint().filter((code) => stickerGlyphAdvance(String.fromCodePoint(code)) !== expectedAdvance(code));
    expect(wrong).toEqual([]);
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
