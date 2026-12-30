/**
 * **L'ÉCOUTE EN ORBITE AUTOUR DE L'AVATAR** (#22495, port d'`AvatarListeningOrbitLayout`, iOS #19854) — la
 * géométrie, en valeurs : le texte suit un cercle posé au-delà de l'anneau de story, sans couvrir le visage, et le
 * cercle fait un tour en 14 s. Le dessin (`components/listening-orbit.tsx`) lit ces valeurs et ne décide rien.
 *
 *   rayon = avatar/2 + 3 + 2,5 + 1,5 + police/2   police = max(8, arrondi(avatar × 0,17))
 *
 * Les valeurs sont celles de la loi partagée (`resolveAvatarAdornments`, #22621), lues sur l'EMPREINTE de l'avatar :
 * une décoration posée dans l'empreinte ne rapetisse ni n'éteint l'orbite. `outerRadius`, le rayon que peint un cadre
 * qui en déborde, l'écarte d'autant (#20532).
 *   12 % du tour restent vides entre la fin et le début ; un texte trop long se termine par « … ».
 *
 * Sous 40 px, le texte ne se lirait plus : l'orbite ne se pose pas, et l'avatar dit l'écoute quand même.
 */

import { AVATAR_ADORNMENT_LAW, resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';
import { ringRadius } from '@/components/rail-tile';

export const LISTENING_ORBIT_MIN_SIZE = AVATAR_ADORNMENT_LAW.orbit.minAvatar;

/** Un tour complet : assez lent pour se lire en suivant. */
export const LISTENING_ORBIT_TURN_SECONDS = 14;

/** La part du tour laissée vide entre la fin et le début du texte. */
export const LISTENING_ORBIT_CLOSING_GAP = 0.12;

export const LISTENING_ORBIT_ELLIPSIS = '…';

/** Le bord extérieur de l'anneau de story d'un avatar (anneau = taille + 6, trait doublé jusqu'à 5). */
export const storyRingOuterRadius = (avatarSize: number): number => avatarSize / 2 + AVATAR_ADORNMENT_LAW.orbit.storyRingOutset;

const orbitOf = (avatarSize: number, outerRadius?: number) => resolveAvatarAdornments({ nominal: avatarSize, ...ringRadius(outerRadius) }).orbit;

/** La taille des lettres : 17 % du diamètre, arrondie, jamais sous 8. */
export const orbitFontSize = (avatarSize: number): number => orbitOf(avatarSize).fontSize;

/** Le rayon où se centrent les lettres : leur pied passe au-delà de l'anneau de story. */
export const orbitRadius = (avatarSize: number, outerRadius?: number): number => orbitOf(avatarSize, outerRadius).radius;

/** Le côté du carré qui contient l'orbite et le haut de ses lettres. */
export const orbitSide = (avatarSize: number, outerRadius?: number): number => orbitOf(avatarSize, outerRadius).side;

/** Ce que l'orbite déborde du cercle de l'avatar jusqu'au haut de ses lettres : la marge qu'une ligne lui réserve. */
export const orbitReach = (avatarSize: number, outerRadius?: number): number => orbitOf(avatarSize, outerRadius).reach;

export const orbitCircumference = (avatarSize: number, outerRadius?: number): number => 2 * Math.PI * orbitRadius(avatarSize, outerRadius);

export const showsListeningOrbit = (avatarSize: number): boolean => orbitOf(avatarSize).drawn;

const SEGMENTER = new Intl.Segmenter('und', { granularity: 'grapheme' });

/** Les graphèmes d'un texte : un émoji composé (🎵, un drapeau) n'est jamais coupé en deux sur le tour. */
export const orbitGraphemes = (text: string): readonly string[] => Array.from(SEGMENTER.segment(text), (part) => part.segment);

/**
 * Les graphèmes qui tiennent sur le tour, la fin laissée vide ; un texte trop long garde ce qui tient avec « … » et se
 * termine par lui. `widths` est la largeur de chaque graphème, dans l'ordre.
 */
export function fittedOrbitText(params: {
  readonly graphemes: readonly string[];
  readonly widths: readonly number[];
  readonly circumference: number;
  readonly ellipsisWidth: number;
}): readonly string[] {
  const room = params.circumference * (1 - LISTENING_ORBIT_CLOSING_GAP);
  const total = params.widths.reduce((sum, width) => sum + width, 0);
  if (total <= room) return params.graphemes;
  const kept = params.graphemes.reduce<{ readonly chars: readonly string[]; readonly used: number; readonly closed: boolean }>(
    (acc, grapheme, index) => {
      const width = params.widths[index] ?? 0;
      if (acc.closed || acc.used + width + params.ellipsisWidth > room) return { ...acc, closed: true };
      return { chars: [...acc.chars, grapheme], used: acc.used + width, closed: false };
    },
    { chars: [], used: 0, closed: false },
  );
  return [...kept.chars, LISTENING_ORBIT_ELLIPSIS];
}

const WIDE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{1100}-\u{11FF}\u{2E80}-\u{9FFF}\u{AC00}-\u{D7AF}\u{F900}-\u{FAFF}]/u;
const NARROW = /^[iljI.,:;'’!|·\s]$/u;

/**
 * La largeur d'un graphème quand aucun moteur de mesure n'est là (rendu serveur, témoins) : pleine chasse pour un
 * émoji ou un idéogramme, étroite pour i, l, la ponctuation et l'espace, moyenne ailleurs. Le navigateur mesure
 * (`measureText`) ; cette estimation ne sert qu'à décider de la troncature sans lui.
 */
export function estimatedGraphemeWidth(grapheme: string, fontSize: number): number {
  if (WIDE.test(grapheme)) return fontSize;
  if (NARROW.test(grapheme)) return fontSize * 0.3;
  return fontSize * 0.58;
}

/** Le chemin du cercle, au centre du carré, qui commence en HAUT et tourne dans le sens horaire. */
export function orbitPath(avatarSize: number, outerRadius?: number): string {
  const center = orbitSide(avatarSize, outerRadius) / 2;
  const radius = orbitRadius(avatarSize, outerRadius);
  const round = (value: number): number => Math.round(value * 100) / 100;
  const top = round(center - radius);
  const diameter = round(2 * radius);
  const r = round(radius);
  return `M ${round(center)} ${top} a ${r} ${r} 0 1 1 0 ${diameter} a ${r} ${r} 0 1 1 0 -${diameter}`;
}
