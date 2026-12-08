/**
 * LA TAILLE D'UN STICKER EN CONVERSATION (#22875) — elle dépend du sticker, et
 * la fusion de deux moitiés est le plus grand.
 *
 * Un sticker déclare un gabarit (`small`, `medium`, `large`), `medium` quand il
 * ne dit rien. Une fusion ignore le gabarit de ses moitiés : elle tient la
 * place de deux messages, et prend le rapport le plus grand.
 *
 * Sur un écran étroit, la fusion est ramenée à la part de largeur qui revient à
 * un sticker, et TOUS les stickers rétrécissent du même rapport : les
 * proportions tiennent, et la fusion reste la plus grande à toute largeur. Sur
 * un écran large, rien ne grandit au-delà de son gabarit.
 *
 * Le résultat est un côté entier, en points (iOS) ou en pixels CSS (web).
 *
 * Miroir, mêmes vecteurs (`fixtures/sticker-size/sticker-size.vectors.json`) :
 * `StickerSizeLaw` (MeeshySDK). Les deux lois font les mêmes opérations dans le
 * même ordre, pour arrondir pareil.
 */

export const STICKER_GAUGES = ['small', 'medium', 'large'] as const;
export type StickerGauge = (typeof STICKER_GAUGES)[number];

export const isStickerGauge = (value: unknown): value is StickerGauge =>
  typeof value === 'string' && (STICKER_GAUGES as readonly string[]).includes(value);

/** Le côté d'un sticker `medium` quand la largeur ne contraint rien. */
export const STICKER_SIZE_UNIT = 200;

export const STICKER_GAUGE_RATIOS: Readonly<Record<StickerGauge, number>> = { small: 0.75, medium: 1, large: 1.2 };

export const STICKER_FUSION_RATIO = 1.4;

/** La part de la largeur de la conversation que le plus grand sticker peut occuper. */
export const STICKER_WIDTH_SHARE = 0.78;

export type StickerSizeInput = {
  readonly gauge?: StickerGauge | null;
  /** Vrai pour le sticker entier qu'affichent deux moitiés réunies. */
  readonly fused: boolean;
  readonly conversationWidth: number;
  readonly unit?: number;
};

export const stickerDisplaySide = ({ gauge, fused, conversationWidth, unit = STICKER_SIZE_UNIT }: StickerSizeInput): number => {
  if (!(conversationWidth > 0) || !(unit > 0) || !Number.isFinite(unit)) return 0;
  const ratio = fused ? STICKER_FUSION_RATIO : STICKER_GAUGE_RATIOS[gauge ?? 'medium'];
  const scale = Math.min(1, (conversationWidth * STICKER_WIDTH_SHARE) / (unit * STICKER_FUSION_RATIO));
  return Math.round(unit * ratio * scale);
};
