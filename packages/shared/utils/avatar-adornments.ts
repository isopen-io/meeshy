/**
 * **CE QUE PORTE UN AVATAR SE DIMENSIONNE ICI, ET NULLE PART AILLEURS** (#22621) — point de présence, humeur, pastille
 * de cercle, batterie (et le téléphone injoignable qui prend son coin), 👀 d'épiage (#26255), orbite d'écoute.
 *
 * UNE grandeur décide des TAILLES : `nominal`, la taille que l'hôte DEMANDE (44 dans une liste) — l'EMPREINTE de
 * l'avatar, jamais le visage tel qu'il est peint. Deux lignes voisines ont donc des badges de la même taille, quelle
 * que soit la décoration de chacun.
 *
 * **LES BADGES SE POSENT HORS DE LA DÉCORATION, JAMAIS SUR ELLE** (décision porteur du 2026-11-24, #20532). Sans
 * décoration, ils sont sur le cercle de l'empreinte, à 45°. Un contour simple, un cadre illustré fixe ou animé donne
 * `outerRadius`, le rayon de ce qu'il peint : chaque badge glisse alors le long de la diagonale de SON coin jusqu'à le
 * laisser entier hors de ce cercle, au liseré près. L'orbite d'écoute s'en écarte de la même façon. L'anneau de story
 * n'est pas une décoration : il ne déplace rien.
 *
 * Trois règles donnent à chaque emplacement la taille qui lui va :
 * 1. **Un plancher de lisibilité.** Un glyphe se lit ou ne se pose pas : jamais d'icône de 7 px.
 * 2. **Une croissance amortie.** Jusqu'à 56, un badge suit l'avatar ; au-delà, il ne grandit plus qu'à 45 % de ce que
 *    l'avatar gagne (`avatarBadgeScale`). Un profil se regarde à la distance d'une ligne : son point de présence n'a
 *    pas à doubler, et le visage reste le sujet.
 * 3. **Un seuil d'apparition.** Un petit avatar ne porte que l'essentiel — la présence et l'humeur partout (la
 *    cellule de frappe porte l'humeur du meneur, #9065), le cercle et 👀 dès 28, la batterie dès 36, l'écoute dès 40. Ce
 *    qui ne se dessine pas se DIT encore au lecteur d'écran.
 *
 * | emplacement (taille)                  | présence | humeur | cercle | 👀 | batterie | écoute |
 * |---------------------------------------|----------|--------|--------|----|----------|--------|
 * | réaction, frappe, pile (20–27)        | oui      | oui    | —      | —  | —        | —      |
 * | bulle, commentaire (28–35)            | oui      | oui    | oui    | oui | —       | —      |
 * | composer, épingle (36–39)             | oui      | oui    | oui    | oui | oui     | —      |
 * | ligne de liste, en-tête (40–63)       | oui      | oui    | oui    | oui | oui     | oui    |
 * | rail, fiche, profil (64 et plus)      | oui, amortie | oui, amortie | oui, amorti | oui, amorti | oui, amortie | oui, amortie |
 *
 * 👀 tient le quatrième coin, en HAUT côté FIN : la batterie est en haut côté début, le cercle en bas côté début, la
 * présence et l'humeur en bas côté fin. Il ne déplace aucun d'eux.
 *
 * Les coordonnées partent du coin haut, côté DÉBUT de ligne, de l'empreinte. Les valeurs sont rendues sans
 * arrondi (sauf le liseré, au demi-point) : chaque client arrondit à sa grille. Miroirs : `AvatarAdornments.swift`
 * (SDK iOS) et `AvatarAdornments.kt` (Android), qui rejouent `design/appearance/avatar-adornments-fixtures.json`.
 */

export const AVATAR_ADORNMENT_LAW = {
  scale: { knee: 56, slopeBeyond: 0.45 },
  rim: { ratio: 0.045, min: 1.5, max: 3 },
  presence: { ratio: 0.26, hereRatio: 0.3, minDiameter: 6 },
  mood: { ratio: 0.42, minSide: 9, glyphRatio: 0.65, overhangRatio: 0.06 },
  circle: { ratio: 0.36, minDiameter: 10, maxDiameter: 30, minAvatar: 28, glyphRatio: 0.6 },
  peek: { ratio: 0.4, minDiameter: 12, maxDiameter: 32, minAvatar: 28, glyphRatio: 0.68 },
  /** Le fond d'un badge de coin, en liserés : la capsule de la batterie (large, haut) et le disque du téléphone. */
  plate: { batteryXRims: 1.5, batteryYRims: 1, discRims: 1 },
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

/** Le point à 45° sur le cercle de l'empreinte, en fraction de son diamètre : (1 + cos 45°) / 2. */
const FAR_ANCHOR = (1 + Math.SQRT1_2) / 2;
const NEAR_ANCHOR = 1 - FAR_ANCHOR;

type Point = { readonly x: number; readonly y: number };

export type AvatarAdornments = {
  /** Le liseré qui détache un badge du visage, commun à tous. */
  readonly rim: number;
  readonly presence: { readonly diameter: number; readonly center: Point };
  readonly mood: { readonly drawn: boolean; readonly side: number; readonly glyph: number; readonly overhang: number };
  readonly circle: { readonly drawn: boolean; readonly diameter: number; readonly glyph: number; readonly center: Point };
  /** 👀 « quelqu'un épie cette conversation » (#26255) : coin haut, côté FIN ; `center` en est le milieu. */
  readonly peek: { readonly drawn: boolean; readonly diameter: number; readonly glyph: number; readonly center: Point };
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
  /**
   * Le rayon de ce qu'une décoration équipée peint autour du visage — l'empreinte elle-même (`nominal / 2`) quand le
   * cadre tient dedans, davantage quand il en déborde ; absent : l'avatar n'a pas de décoration. Tous les badges et
   * l'orbite d'écoute passent au-delà.
   */
  readonly outerRadius?: number;
  /** Le point indigo « ici », un peu plus gros que la pastille de présence. */
  readonly here?: boolean;
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const toHalf = (value: number): number => Math.round(value * 2) / 2;
const usable = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;

/**
 * De combien un badge s'écarte, sur chaque axe, le long de la diagonale de son coin. `x` et `y` : la distance de son
 * centre ROND (rayon compris dans `reach`) au centre de l'avatar, comptée vers son coin. `reach` : la distance à tenir.
 */
const outward = (x: number, y: number, reach: number): number =>
  Math.max(0, (Math.sqrt(Math.max(0, 2 * reach * reach - (x - y) * (x - y))) - x - y) / 2);

export function resolveAvatarAdornments({ nominal, outerRadius, here = false }: AvatarAdornmentInput): AvatarAdornments {
  const law = AVATAR_ADORNMENT_LAW;
  const size = usable(nominal) ? nominal : 0;
  const painted = usable(outerRadius) ? outerRadius : 0;
  const shown = size > 0;
  const scale = avatarBadgeScale(size);
  const sized = (value: number): number => (shown ? value : 0);

  const rim = sized(clamp(toHalf(scale * law.rim.ratio), law.rim.min, law.rim.max));
  const half = size / 2;
  const push = (x: number, y: number, radius: number): number => (painted > 0 && shown ? outward(x, y, painted + rim + radius) : 0);
  const onCircle = half * Math.SQRT1_2;

  const presenceDiameter = sized(Math.max(law.presence.minDiameter, scale * (here ? law.presence.hereRatio : law.presence.ratio)));
  const presencePush = push(onCircle, onCircle, presenceDiameter / 2);
  const circleDiameter = sized(clamp(scale * law.circle.ratio, law.circle.minDiameter, law.circle.maxDiameter));
  const moodSide = sized(Math.max(law.mood.minSide, scale * law.mood.ratio, size >= law.circle.minAvatar ? circleDiameter : 0));
  const moodOverhang = scale * law.mood.overhangRatio;
  const moodReach = half + moodOverhang - moodSide / 2;
  const circlePush = push(onCircle, onCircle, circleDiameter / 2);
  const peekDiameter = sized(clamp(scale * law.peek.ratio, law.peek.minDiameter, law.peek.maxDiameter));
  const iconWidth = sized(clamp(scale * law.battery.widthRatio, law.battery.minWidth, law.battery.maxWidth));
  const iconHeight = iconWidth / law.battery.bodyAspect;
  const phoneGlyph = sized(clamp(scale * law.phone.ratio, law.phone.minGlyph, law.phone.maxGlyph));
  const peekPush = push(onCircle, onCircle, peekDiameter / 2);
  const corner: Point = shown ? { x: scale * law.battery.offsetXRatio, y: scale * law.battery.offsetYRatio } : { x: 0, y: 0 };
  const capsuleEnd = iconHeight / 2 + rim * law.plate.batteryYRims;
  const capsuleWidth = iconWidth + 2 * rim * law.plate.batteryXRims;
  const batteryPush = push(half - (corner.x + capsuleWidth - capsuleEnd), half - (corner.y + capsuleEnd), capsuleEnd);
  const discRadius = phoneGlyph / 2 + rim * law.plate.discRims;
  const phonePush = push(half - (corner.x + discRadius), half - (corner.y + discRadius), discRadius);
  const cornerDrawn = size >= law.battery.minAvatar;

  const fontSize = sized(clamp(Math.round(scale * law.orbit.fontRatio), law.orbit.minFont, law.orbit.maxFont));
  const radius = Math.max(size / 2 + law.orbit.storyRingOutset, painted) + law.orbit.gap + fontSize / 2;

  return {
    rim,
    presence: {
      diameter: presenceDiameter,
      center: { x: size * FAR_ANCHOR + presencePush, y: size * FAR_ANCHOR + presencePush },
    },
    mood: {
      drawn: shown,
      side: moodSide,
      glyph: moodSide * law.mood.glyphRatio,
      overhang: moodOverhang + push(moodReach, moodReach, moodSide / 2),
    },
    circle: {
      drawn: size >= law.circle.minAvatar,
      diameter: circleDiameter,
      glyph: circleDiameter * law.circle.glyphRatio,
      center: { x: size * NEAR_ANCHOR - circlePush, y: size * FAR_ANCHOR + circlePush },
    },
    peek: {
      drawn: size >= law.peek.minAvatar,
      diameter: peekDiameter,
      glyph: peekDiameter * law.peek.glyphRatio,
      center: { x: size * FAR_ANCHOR + peekPush, y: size * NEAR_ANCHOR - peekPush },
    },
    battery: {
      drawn: cornerDrawn,
      iconWidth,
      iconHeight,
      showsLevel: cornerDrawn && iconWidth >= law.battery.minLevelWidth,
      offset: { x: corner.x - batteryPush, y: corner.y - batteryPush },
    },
    phone: {
      drawn: cornerDrawn,
      glyph: phoneGlyph,
      offset: { x: corner.x - phonePush, y: corner.y - phonePush },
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
