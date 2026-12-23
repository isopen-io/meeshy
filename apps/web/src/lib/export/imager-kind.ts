/**
 * **LE TYPE DU CONTENU SUR LA CARTE** (#25964) — LOI PURE à trois miroirs,
 * vecteurs `packages/shared/fixtures/imager/kind.vectors.json`. Une carte née
 * d'une publication ou d'un commentaire peut dire ce qu'elle montre, en mot, en
 * icône ou les deux. Un message n'a pas de type à dire.
 */
export const CARD_KINDS = ['post', 'reel', 'story', 'mood', 'comment'] as const;
export type CardKind = (typeof CARD_KINDS)[number];

export const CARD_KIND_BADGES = ['none', 'label', 'icon', 'full'] as const;
export type CardKindBadge = (typeof CARD_KIND_BADGES)[number];
export const DEFAULT_KIND_BADGE: CardKindBadge = 'none';

const SUPPORTS: Readonly<Record<string, CardKind>> = { POST: 'post', REEL: 'reel', STORY: 'story', STATUS: 'mood' };

/** Le support en tête se nomme ; sans lui, une carte de commentaire dit « Commentaire ». */
export function cardKindOf(card: { readonly support: string | null; readonly supportPainted: boolean; readonly comment: boolean }): CardKind | null {
  const support = card.support === null ? null : (SUPPORTS[card.support.toUpperCase()] ?? 'post');
  if (support !== null && card.supportPainted) return support;
  return card.comment ? 'comment' : support;
}

export const paintedKind = (kind: CardKind | null, badge: CardKindBadge): { readonly kind: CardKind; readonly icon: boolean; readonly label: boolean } | null =>
  kind === null || badge === 'none' ? null : { kind, icon: badge !== 'label', label: badge !== 'icon' };
