import type { SceneLinkStyle } from '@meeshy/shared/utils/scene-sticker-style';
import { SCENE_CONTENT_CARD } from '@meeshy/shared/utils/scene-content-card';

import { DEFAULT_STICKER_BASE_SIZE } from './sticker';
import { cqw } from './units';

/**
 * **LES COTES ET LES COULEURS D'UN LIEN POSÉ** (#25082, #26804, #26806) —
 * toutes proportionnelles au côté du sticker, miroir de
 * `StickerTemplateMetrics` et `StickerTemplatePalette` (iOS). Le côté voyage
 * dans `--scene-side` ; l'échelle posée, elle, vient du cadre de l'objet
 * (`SceneObjectFrame`) et ne se compte pas ici une seconde fois.
 */
const DESIGN_WIDTH = 1080;

export const SCENE_SIDE = '--scene-side';

export const sceneSide = (factor: number): string => `calc(var(${SCENE_SIDE}) * ${Math.round(factor * 10_000) / 10_000})`;

/** Le côté d'un sticker, en unités de la scène rendue. */
export const sceneSideOf = (baseSize: unknown): string =>
  cqw((typeof baseSize === 'number' && baseSize > 0 ? baseSize : DEFAULT_STICKER_BASE_SIZE) / DESIGN_WIDTH);

/** Une cote de la carte de publication, écrite en points de la scène pour un côté de 140. */
export const cardUnit = (points: number): string => sceneSide(points / SCENE_CONTENT_CARD.designSide);

export const LINK_METRICS = { horizontal: 22 / 42, vertical: 14 / 42, gap: 10 / 42 } as const;

const WHITE = '#FFFFFF';
const NIGHT = '#111827';
const PAPER = '#FBBF24';
const PAPER_INK = '#1F2937';

export const LINK_PALETTE = {
  label: 'var(--ios-indigo-900)',
  surface: 'color-mix(in srgb, var(--ios-indigo-50) 94%, transparent)',
  hairline: 'var(--ios-indigo-300)',
  accent: 'var(--ios-indigo-500)',
  pin: 'var(--ios-error)',
  park: 'color-mix(in srgb, var(--ios-indigo-500) 16%, transparent)',
  ground: 'color-mix(in srgb, var(--ios-indigo-500) 10%, transparent)',
  detail: 'color-mix(in srgb, var(--ios-indigo-900) 62%, transparent)',
  count: 'color-mix(in srgb, var(--ios-indigo-900) 72%, transparent)',
} as const;

/** Le fond et l'encre des quatre formes qui partagent la même face (`LinkStickerFace`). */
export const LINK_FORM_LOOK = {
  'link.button': { ink: WHITE, hostInk: WHITE, background: 'linear-gradient(to bottom, var(--ios-indigo-500), var(--ios-purple-500))', radius: sceneSide(0.5) },
  'link.outline': { ink: WHITE, hostInk: WHITE, background: 'transparent', radius: '999px', border: `max(1.5px, ${sceneSide(0.07)}) ${WHITE}` },
  'link.dark': { ink: WHITE, hostInk: 'var(--ios-indigo-300)', background: NIGHT, radius: sceneSide(0.4) },
  'link.note': { ink: PAPER_INK, hostInk: PAPER_INK, background: PAPER, radius: '0' },
} as const satisfies Partial<
  Record<SceneLinkStyle, { readonly ink: string; readonly hostInk: string; readonly background: string; readonly radius: string; readonly border?: string }>
>;

/** Le coin plié de la note : la feuille ne s'incline pas, l'auteur la tourne. */
export const NOTE_FOLD = { side: sceneSide(LINK_METRICS.vertical * 1.1 * 1.4), ink: 'color-mix(in srgb, #1F2937 22%, transparent)' } as const;

/** La couverture d'une publication sans image : le dégradé d'iOS, sous l'icône de sa sorte. */
export const CONTENT_COVER = {
  ground: 'linear-gradient(to bottom, var(--ios-indigo-500), var(--ios-indigo-900))',
  glyph: 'color-mix(in srgb, #FFFFFF 85%, transparent)',
  pill: 'color-mix(in srgb, #000000 55%, transparent)',
  scrim: 'linear-gradient(to bottom, transparent, color-mix(in srgb, #000000 70%, transparent))',
  ink: WHITE,
} as const;
