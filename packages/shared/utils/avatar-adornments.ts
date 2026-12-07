/**
 * **CE QUE PORTE UN AVATAR SE DIMENSIONNE ICI, ET NULLE PART AILLEURS** (#22621) — point de présence, humeur, pastille
 * de cercle, batterie (et le téléphone injoignable qui prend son coin), orbite d'écoute.
 *
 * Deux grandeurs, jamais confondues :
 * - `nominal` — la taille que l'hôte DEMANDE (44 dans une liste). Toutes les TAILLES en découlent : deux lignes
 *   voisines portent donc les mêmes badges, que la personne ait un contour ou non.
 * - `face` — le diamètre du disque du visage tel qu'il est PEINT. Un contour posé dans l'empreinte le réduit (84 %) ;
 *   les ANCRES s'y posent, pour qu'un badge reste accroché au visage.
 *
 * Trois règles donnent à chaque emplacement la taille qui lui va :
 * 1. **Un plancher de lisibilité.** Un glyphe se lit ou ne se pose pas : jamais d'icône de 7 px.
 * 2. **Une croissance amortie.** Jusqu'à 56, un badge suit l'avatar ; au-delà, il ne grandit plus qu'à 45 % de ce que
 *    l'avatar gagne (`avatarBadgeScale`). Un profil se regarde à la distance d'une ligne : son point de présence n'a
 *    pas à doubler, et le visage reste le sujet.
 * 3. **Un seuil d'apparition.** Un petit avatar ne porte que l'essentiel — la présence partout, l'humeur et le cercle
 *    dès 28, la batterie dès 36, l'écoute dès 40. Ce qui ne se dessine pas se DIT encore au lecteur d'écran.
 *
 * | emplacement (taille)                  | présence | humeur | cercle | batterie | écoute |
 * |---------------------------------------|----------|--------|--------|----------|--------|
 * | réaction, frappe, pile (20–27)        | oui      | —      | —      | —        | —      |
 * | bulle, commentaire (28–35)            | oui      | oui    | oui    | —        | —      |
 * | composer, épingle (36–39)             | oui      | oui    | oui    | oui      | —      |
 * | ligne de liste, en-tête (40–63)       | oui      | oui    | oui    | oui      | oui    |
 * | rail, fiche, profil (64 et plus)      | oui, amortie | oui, amortie | oui, amorti | oui, amortie | oui, amortie |
 *
 * Les coordonnées partent du coin haut, côté DÉBUT de ligne, de la boîte du visage. Les valeurs sont rendues sans
 * arrondi (sauf le liseré, au demi-point) : chaque client arrondit à sa grille. Miroirs : `AvatarAdornments.swift`
 * (SDK iOS) et `AvatarAdornments.kt` (Android), qui rejouent `design/appearance/avatar-adornments-fixtures.json`.
 */

export const AVATAR_ADORNMENT_LAW = {
  scale: { knee: 56, slopeBeyond: 0.45 },
  rim: { ratio: 0.045, min: 1.5, max: 3 },
  presence: { ratio: 0.26, hereRatio: 0.3, minDiameter: 6 },
  mood: { ratio: 0.42, minSide: 14, minAvatar: 28, glyphRatio: 0.65, overhangRatio: 0.06 },
  circle: { ratio: 0.36, minDiameter: 14, maxDiameter: 30, minAvatar: 28, glyphRatio: 0.6 },
  battery: {
    widthRatio: 0.46,
    minWidth: 18,
    maxWidth: 34,
    bodyAspect: 2.1,
    minAvatar: 36,
    minLevelWidth: 22,
    offsetXRatio: -0.08,
    offsetYRatio: -0.04,
  },
  phone: { ratio: 0.3, minGlyph: 12, maxGlyph: 22 },
  orbit: { minAvatar: 40, fontRatio: 0.17, minFont: 8, maxFont: 14, storyRingOutset: 5.5, gap: 1.5 },
} as const;

/**
 * La taille PERÇUE d'un avatar, celle sur laquelle ses badges se règlent : l'avatar lui-même jusqu'à 56, puis 45 % de
 * ce qu'il gagne. 44 → 44 ; 88 → 70,4 ; 112 → 81,2.
 */
export const avatarBadgeScale = (nominal: number): number => {
  const { knee, slopeBeyond } = AVATAR_ADORNMENT_LAW.scale;
  return nominal <= knee ? nominal : knee + (nominal - knee) * slopeBeyond;
};

/** Le point à 45° sur le cercle du visage, en fraction de son diamètre : (1 + cos 45°) / 2. */
const FAR_ANCHOR = (1 + Math.SQRT1_2) / 2;
const NEAR_ANCHOR = 1 - FAR_ANCHOR;

type Point = { readonly x: number; readonly y: number };

export type AvatarAdornments = {
  /** Le liseré qui détache un badge du visage, commun à tous. */
  readonly rim: number;
  readonly presence: { readonly diameter: number; readonly center: Point };
  readonly mood: { readonly drawn: boolean; readonly side: number; readonly glyph: number; readonly overhang: number };
  readonly circle: { readonly drawn: boolean; readonly diameter: number; readonly glyph: number; readonly center: Point };
  readonly battery: {
    readonly drawn: boolean;
    readonly iconWidth: number;
    readonly iconHeight: number;
    readonly showsLevel: boolean;
    readonly offset: Point;
  };
  readonly phone: { readonly drawn: boolean; readonly glyph: number; readonly offset: Point };
  readonly orbit: {
    readonly drawn: boolean;
    readonly fontSize: number;
    readonly radius: number;
    readonly side: number;
    readonly reach: number;
  };
};

export type AvatarAdornmentInput = {
  readonly nominal: number;
  /** Le disque du visage quand un contour le réduit dans l'empreinte ; absent : le visage EST la taille nominale. */
  readonly face?: number;
  /** Le point indigo « ici », un peu plus gros que la pastille de présence. */
  readonly here?: boolean;
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const toHalf = (value: number): number => Math.round(value * 2) / 2;
const usable = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;

export function resolveAvatarAdornments({ nominal, face, here = false }: AvatarAdornmentInput): AvatarAdornments {
  const law = AVATAR_ADORNMENT_LAW;
  const size = usable(nominal) ? nominal : 0;
  const disc = usable(face) ? Math.min(face, size) : size;
  const shown = size > 0;
  const scale = avatarBadgeScale(size);
  const sized = (value: number): number => (shown ? value : 0);

  const moodSide = sized(Math.max(law.mood.minSide, scale * law.mood.ratio));
  const circleDiameter = sized(clamp(scale * law.circle.ratio, law.circle.minDiameter, law.circle.maxDiameter));
  const iconWidth = sized(clamp(scale * law.battery.widthRatio, law.battery.minWidth, law.battery.maxWidth));
  const corner: Point = shown ? { x: scale * law.battery.offsetXRatio, y: scale * law.battery.offsetYRatio } : { x: 0, y: 0 };
  const cornerDrawn = size >= law.battery.minAvatar;

  const fontSize = sized(clamp(Math.round(scale * law.orbit.fontRatio), law.orbit.minFont, law.orbit.maxFont));
  const radius = Math.max(disc / 2 + law.orbit.storyRingOutset, size / 2) + law.orbit.gap + fontSize / 2;

  return {
    rim: sized(clamp(toHalf(scale * law.rim.ratio), law.rim.min, law.rim.max)),
    presence: {
      diameter: sized(Math.max(law.presence.minDiameter, scale * (here ? law.presence.hereRatio : law.presence.ratio))),
      center: { x: disc * FAR_ANCHOR, y: disc * FAR_ANCHOR },
    },
    mood: {
      drawn: size >= law.mood.minAvatar,
      side: moodSide,
      glyph: moodSide * law.mood.glyphRatio,
      overhang: scale * law.mood.overhangRatio,
    },
    circle: {
      drawn: size >= law.circle.minAvatar,
      diameter: circleDiameter,
      glyph: circleDiameter * law.circle.glyphRatio,
      center: { x: disc * NEAR_ANCHOR, y: disc * FAR_ANCHOR },
    },
    battery: {
      drawn: cornerDrawn,
      iconWidth,
      iconHeight: iconWidth / law.battery.bodyAspect,
      showsLevel: cornerDrawn && iconWidth >= law.battery.minLevelWidth,
      offset: corner,
    },
    phone: {
      drawn: cornerDrawn,
      glyph: sized(clamp(scale * law.phone.ratio, law.phone.minGlyph, law.phone.maxGlyph)),
      offset: corner,
    },
    orbit: {
      drawn: size >= law.orbit.minAvatar,
      fontSize,
      radius: sized(radius),
      side: sized(2 * (radius + fontSize)),
      reach: sized(radius + fontSize / 2 - size / 2),
    },
  };
}
