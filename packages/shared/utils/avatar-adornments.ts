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
 * Les coordonnées partent du coin haut, côté DÉBUT de ligne, de la boîte du visage. Les valeurs sont rendues sans
 * arrondi : chaque client arrondit à sa grille. Miroirs : `AvatarAdornments.swift` (SDK iOS) et
 * `AvatarAdornments.kt` (Android), qui rejouent `design/appearance/avatar-adornments-fixtures.json`.
 */

export const AVATAR_ADORNMENT_LAW = {
  presence: { ratio: 0.26, hereRatio: 0.3, minDiameter: 6, rim: 2 },
  mood: { ratio: 0.42, glyphRatio: 0.65, overhangRatio: 0.06 },
  circle: { ratio: 0.32, minDiameter: 14, maxDiameter: 30, minAvatar: 28, glyphRatio: 0.52 },
  battery: {
    capsuleRatio: 0.36,
    minCapsule: 14,
    maxCapsule: 30,
    iconRatio: 0.74,
    bodyAspect: 2.1,
    minAvatar: 24,
    minLevelIconHeight: 12,
    offsetXRatio: -0.08,
    offsetYRatio: -0.04,
  },
  phone: { ratio: 0.32, minGlyph: 12 },
  orbit: { minAvatar: 40, fontRatio: 0.17, minFont: 8, storyRingOutset: 5.5, gap: 1.5 },
} as const;

/** Le point à 45° sur le cercle du visage, en fraction de son diamètre : (1 + cos 45°) / 2. */
const FAR_ANCHOR = (1 + Math.SQRT1_2) / 2;
const NEAR_ANCHOR = 1 - FAR_ANCHOR;

type Point = { readonly x: number; readonly y: number };

export type AvatarAdornments = {
  readonly presence: { readonly diameter: number; readonly rim: number; readonly center: Point };
  readonly mood: { readonly side: number; readonly glyph: number; readonly overhang: number };
  readonly circle: { readonly drawn: boolean; readonly diameter: number; readonly glyph: number; readonly center: Point };
  readonly battery: {
    readonly drawn: boolean;
    readonly capsuleHeight: number;
    readonly iconHeight: number;
    readonly iconWidth: number;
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
const usable = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;

export function resolveAvatarAdornments({ nominal, face, here = false }: AvatarAdornmentInput): AvatarAdornments {
  const law = AVATAR_ADORNMENT_LAW;
  const size = usable(nominal) ? nominal : 0;
  const disc = usable(face) ? Math.min(face, size) : size;
  const shown = size > 0;

  const moodSide = size * law.mood.ratio;
  const circleDiameter = shown ? clamp(size * law.circle.ratio, law.circle.minDiameter, law.circle.maxDiameter) : 0;
  const capsuleHeight = shown ? clamp(size * law.battery.capsuleRatio, law.battery.minCapsule, law.battery.maxCapsule) : 0;
  const iconHeight = capsuleHeight * law.battery.iconRatio;
  const corner: Point = shown ? { x: size * law.battery.offsetXRatio, y: size * law.battery.offsetYRatio } : { x: 0, y: 0 };
  const cornerDrawn = size >= law.battery.minAvatar;

  const fontSize = shown ? Math.max(law.orbit.minFont, Math.round(size * law.orbit.fontRatio)) : 0;
  const radius = Math.max(disc / 2 + law.orbit.storyRingOutset, size / 2) + law.orbit.gap + fontSize / 2;

  return {
    presence: {
      diameter: shown ? Math.max(law.presence.minDiameter, size * (here ? law.presence.hereRatio : law.presence.ratio)) : 0,
      rim: law.presence.rim,
      center: { x: disc * FAR_ANCHOR, y: disc * FAR_ANCHOR },
    },
    mood: { side: moodSide, glyph: moodSide * law.mood.glyphRatio, overhang: size * law.mood.overhangRatio },
    circle: {
      drawn: size >= law.circle.minAvatar,
      diameter: circleDiameter,
      glyph: circleDiameter * law.circle.glyphRatio,
      center: { x: disc * NEAR_ANCHOR, y: disc * FAR_ANCHOR },
    },
    battery: {
      drawn: cornerDrawn,
      capsuleHeight,
      iconHeight,
      iconWidth: iconHeight * law.battery.bodyAspect,
      showsLevel: cornerDrawn && iconHeight >= law.battery.minLevelIconHeight,
      offset: corner,
    },
    phone: { drawn: cornerDrawn, glyph: shown ? Math.max(law.phone.minGlyph, size * law.phone.ratio) : 0, offset: corner },
    orbit: {
      drawn: size >= law.orbit.minAvatar,
      fontSize,
      radius: shown ? radius : 0,
      side: shown ? 2 * (radius + fontSize) : 0,
      reach: shown ? radius + fontSize / 2 - size / 2 : 0,
    },
  };
}
