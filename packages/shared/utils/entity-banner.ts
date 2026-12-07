/**
 * **LA BANNIÈRE D'UNE ENTITÉ A UNE HAUTEUR PAR SURFACE, ET C'EST ICI QU'ELLE SE DÉCIDE** (#22624).
 *
 * Une entité — une personne, une communauté, une conversation — se présente sous une bannière. Une règle, pas une cote
 * par écran : **la bannière s'AFFICHE au rapport où elle est RECADRÉE, 3:1** (`EntityImageFormat` : 1500 × 500 ; les
 * cadres de bannière sont dessinés en 300 × 100). Sa hauteur est donc le tiers de sa LARGEUR, et la surface ne fixe que
 * les bornes entre lesquelles ce tiers reste lisible et ne mange pas l'écran. C'est ce que les trois clients
 * approchaient chacun à la main : 130 pour une bannière pleine largeur d'un téléphone de 390, 120 pour la même en
 * retrait de 16, 76 pour une carte de lien, 56 pour l'en-tête d'une carte de 168, 48 pour celui d'une carte de 160.
 *
 * | surface  | où                                                          | bornes    |
 * |----------|-------------------------------------------------------------|-----------|
 * | `ribbon` | ruban en tête d'une LIGNE de liste (vue Amis)               | 44        |
 * | `strip`  | en-tête d'une petite carte d'entité (suggestion d'ami)      | 44 à 64   |
 * | `link`   | carte de profil, de groupe ou de lien dans une conversation | 64 à 96   |
 * | `card`   | bannière d'une fiche, posée en bloc (profil, invitation)    | 96 à 176  |
 * | `hero`   | héros immersif du profil (kit K27/K28) : fond plein         | 318       |
 *
 * Aux deux bouts, la bannière n'est pas tenue au rapport — elle y est un FOND : le ruban d'une ligne garde la hauteur
 * d'une cible tactile quelle que soit la largeur de la ligne, le héros celle du kit. L'avatar qui chevauche une
 * bannière y mord de la MOITIÉ de son empreinte (`avatarOverlap`).
 *
 * Miroirs GÉNÉRÉS : `EntityBanner.swift` (SDK iOS) et `EntityBanner.kt` (Android), qui rejouent
 * `design/appearance/entity-banner-fixtures.json`.
 */

export const ENTITY_BANNER_LAW = {
  frame: { aspect: 3 },
  avatar: { bite: 0.5 },
  ribbon: { min: 44, max: 44 },
  strip: { min: 44, max: 64 },
  link: { min: 64, max: 96 },
  card: { min: 96, max: 176 },
  hero: { min: 318, max: 318 },
} as const;

export const ENTITY_BANNER_SURFACES = ['ribbon', 'strip', 'link', 'card', 'hero'] as const;

export type EntityBannerSurface = (typeof ENTITY_BANNER_SURFACES)[number];

export type EntityBannerInput = {
  readonly surface: EntityBannerSurface;
  /** La largeur offerte à la bannière. Inconnue ou nulle : la hauteur plancher de la surface. */
  readonly width: number;
  /** L'empreinte de l'avatar qui chevauche la bannière, s'il y en a un. */
  readonly avatar?: number;
};

export type EntityBanner = {
  readonly height: number;
  readonly minHeight: number;
  readonly maxHeight: number;
  /** Le rapport largeur / hauteur que la bannière vise entre ses bornes. */
  readonly aspect: number;
  /** De combien l'avatar mord sur le bas de la bannière. */
  readonly avatarOverlap: number;
};

const usable = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;

export function resolveEntityBanner({ surface, width, avatar }: EntityBannerInput): EntityBanner {
  const law = ENTITY_BANNER_LAW;
  const { min, max } = law[surface];
  const ideal = usable(width) ? width / law.frame.aspect : min;
  return {
    height: Math.min(max, Math.max(min, ideal)),
    minHeight: min,
    maxHeight: max,
    aspect: law.frame.aspect,
    avatarOverlap: usable(avatar) ? avatar * law.avatar.bite : 0,
  };
}
