import type { CSSProperties } from 'react';

/**
 * K51 · MeeshyTranslationMark — LES TEXTES ET LA RECETTE (#18875, #18857).
 *
 * Tout contenu traduit porte la même marque discrète, qui dit d'où il vient et rend
 * l'original d'un geste. Elle ne décide de rien : elle dit ce que l'hôte lui remet — un
 * nom de langue déjà accordé, un booléen, un geste, des mots déjà traduits. Elle ne
 * connaît ni code de langue, ni résolveur du Prisme, ni message : le même booléen choisit
 * le texte de l'hôte ET le libellé de la marque, dans la même image.
 */
export type MeeshyTranslationMarkDensity = 'icon' | 'line' | 'legend';
export type MeeshyTranslationMarkMode = 'translated' | 'original' | 'announce';
/**
 * Ce qui arrive à la version que le geste promet : elle est en route, elle attend le réseau,
 * elle a échoué et se retente, ou elle n'aboutira pas. Absent : le geste est à un toucher.
 */
export type MeeshyTranslationMarkStatus = 'pending' | 'waiting' | 'failed' | 'unavailable';
export type MeeshyTranslationMarkGlyph = 'translate' | 'ring' | 'offline' | 'retry' | 'blocked';
export type MeeshyTranslationMarkGlyphTone = 'accent' | 'ink3' | 'ink' | 'error';
export type MeeshyTranslationMarkToggleTone = 'accent' | 'ink' | 'error';

export type MeeshyTranslationMarkWords = {
  readonly translated: string;
  readonly original: string;
  readonly showOriginal: string;
  readonly showTranslation: string;
  /** Ce qui se dit une fois le geste abouti : « Traduit en français », « Original affiché ». */
  readonly saidTranslation: string;
  readonly saidOriginal: string;
};

export const MEESHY_TRANSLATION_MARK_MEASURE = {
  glyph: 16,
  fontSize: 12.5,
  announceFontSize: 13,
  flag: 16,
  flagSign: 12,
  tapTarget: 44,
  separatorGap: 7,
  pressedScale: 0.94,
  pressedOpacity: 0.62,
  legendRadius: 13,
  legendPadding: [9, 10],
  legendGap: 7,
} as const;

/** Les deux phrases de la marque : la mention (« Traduit de l'italien ») et le verbe de la bascule. */
export const meeshyTranslationMarkTexts = (input: {
  readonly mode: MeeshyTranslationMarkMode;
  readonly sourceLanguageName?: string | undefined;
  readonly originalLanguageName?: string | undefined;
  readonly words: MeeshyTranslationMarkWords;
}): { readonly mention: string; readonly toggle: string } => {
  const { mode, words } = input;
  const named = (head: string, name: string | undefined): string => (name === undefined || name === '' ? head : `${head} ${name}`);
  return mode === 'original'
    ? { mention: named(words.original, input.originalLanguageName), toggle: words.showTranslation }
    : { mention: named(words.translated, input.sourceLanguageName), toggle: words.showOriginal };
};

export type MeeshyTranslationMarkRecipeInput = {
  readonly density: MeeshyTranslationMarkDensity;
  readonly mode: MeeshyTranslationMarkMode;
  readonly hasToggle: boolean;
  readonly isPressed?: boolean | undefined;
  readonly status?: MeeshyTranslationMarkStatus | undefined;
};

export type MeeshyTranslationMarkRecipe = {
  readonly glyph: number;
  readonly fontSize: number;
  readonly flag: number;
  readonly flagSign: number;
  readonly tapTarget: number;
  readonly separatorGap: number;
  readonly showsMention: boolean;
  readonly showsToggle: boolean;
  readonly showsSeparator: boolean;
  readonly glyphKind: MeeshyTranslationMarkGlyph;
  /** Le petit signe posé contre un drapeau, où aucune phrase ne l'explique ; `null` : le drapeau suffit. */
  readonly flagGlyphKind: MeeshyTranslationMarkGlyph | null;
  readonly glyphTone: MeeshyTranslationMarkGlyphTone;
  readonly toggleTone: MeeshyTranslationMarkToggleTone;
  /** Une demande court : la marque se dit occupée. */
  readonly isBusy: boolean;
  /** Le toucher ne fait rien ; tenir la marque ouvre toujours les langues. */
  readonly isInert: boolean;
  readonly pressedScale: number;
  readonly pressedOpacity: number;
  readonly legendRadius: number;
  readonly legendPadding: readonly number[];
  readonly legendGap: number;
};

type StatusLook = Pick<MeeshyTranslationMarkRecipe, 'glyphKind' | 'flagGlyphKind' | 'glyphTone' | 'toggleTone' | 'isBusy' | 'isInert'>;

/** Un état ne s'efface jamais à demi : il change de glyphe et d'encre, à pleine encre. */
const STATUS_LOOKS: Readonly<Record<MeeshyTranslationMarkStatus, StatusLook>> = {
  pending: { glyphKind: 'ring', flagGlyphKind: 'ring', glyphTone: 'accent', toggleTone: 'ink', isBusy: true, isInert: true },
  waiting: { glyphKind: 'offline', flagGlyphKind: 'offline', glyphTone: 'ink', toggleTone: 'ink', isBusy: false, isInert: true },
  failed: { glyphKind: 'retry', flagGlyphKind: 'retry', glyphTone: 'error', toggleTone: 'error', isBusy: false, isInert: false },
  unavailable: { glyphKind: 'translate', flagGlyphKind: 'blocked', glyphTone: 'ink3', toggleTone: 'ink', isBusy: false, isInert: false },
};

const restingLook = (mode: MeeshyTranslationMarkMode): StatusLook => ({
  glyphKind: 'translate',
  flagGlyphKind: null,
  glyphTone: mode === 'original' ? 'ink3' : 'accent',
  toggleTone: 'accent',
  isBusy: false,
  isInert: false,
});

export const meeshyTranslationMarkRecipe = ({ density, mode, hasToggle, status }: MeeshyTranslationMarkRecipeInput): MeeshyTranslationMarkRecipe => {
  const measure = MEESHY_TRANSLATION_MARK_MEASURE;
  const showsToggle = hasToggle && density === 'line' && mode !== 'announce';
  return {
    ...(status === undefined ? restingLook(mode) : STATUS_LOOKS[status]),
    glyph: measure.glyph,
    fontSize: mode === 'announce' ? measure.announceFontSize : measure.fontSize,
    flag: measure.flag,
    flagSign: measure.flagSign,
    tapTarget: measure.tapTarget,
    separatorGap: measure.separatorGap,
    showsMention: density === 'line' && mode !== 'announce',
    showsToggle,
    showsSeparator: showsToggle,
    pressedScale: measure.pressedScale,
    pressedOpacity: measure.pressedOpacity,
    legendRadius: measure.legendRadius,
    legendPadding: measure.legendPadding,
    legendGap: measure.legendGap,
  };
};

const REM = 16;
const rem = (px: number): string => `${px / REM}rem`;

export const meeshyTranslationMarkStyle = (recipe: MeeshyTranslationMarkRecipe, tint: string | undefined): CSSProperties =>
  ({
    '--kit-translation-glyph': rem(recipe.glyph),
    '--kit-translation-font': `${recipe.fontSize / REM}rem`,
    '--kit-translation-flag': rem(recipe.flag),
    '--kit-translation-flag-sign': rem(recipe.flagSign),
    '--kit-translation-target': rem(recipe.tapTarget),
    '--kit-translation-sep': rem(recipe.separatorGap),
    '--kit-translation-pressed': recipe.pressedScale,
    '--kit-translation-pressed-opacity': recipe.pressedOpacity,
    '--kit-translation-legend-radius': rem(recipe.legendRadius),
    '--kit-translation-legend-pad': recipe.legendPadding.map(rem).join(' '),
    '--kit-translation-legend-gap': rem(recipe.legendGap),
    ...(tint === undefined ? {} : { '--kit-translation-tint': tint }),
  }) as CSSProperties;
