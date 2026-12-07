import { segmentText, type TextSegment } from '@meeshy/shared/utils/text-segments';

/**
 * Ce qu'est « un message qui contient un lien » pour le compteur de liens du
 * tableau de bord (#19574) — la définition UNIQUE, partagée par le pli
 * (recalcul et fenêtre planchéisée) et par les chemins incrémentaux : une
 * définition par chemin ferait sauter le compteur au premier recalcul.
 *
 * **Elle est DÉRIVÉE de `segmentText`** (`packages/shared/utils/text-segments.ts`),
 * c'est-à-dire de ce que la bulle DESSINE comme lien — jamais une copie de ses
 * expressions, qui dériverait au premier changement de `TRACKING_TOKEN_BODY`
 * (audit #19574, constat 4). Un lien est donc : une adresse `http(s)://…`
 * (brute, `www.…` sans schéma, ou dans un lien markdown) et le lien court
 * `m+<jeton>` que la passerelle écrit à la place d'une URL rendue traçable. Une
 * adresse e-mail (`mailto:`) n'en est pas un.
 *
 * Un message de LOCALISATION n'en est jamais un, quel que soit son contenu : il
 * a son propre compteur, et c'est la confusion des deux que corrige ce lot.
 */

/** Les trois marqueurs sans lesquels aucun segment de lien n'existe : évite de segmenter le chemin nominal. */
const LINK_HINTS = ['://', 'www.', 'm+'] as const;

const isLinkSegment = (segment: TextSegment): boolean => {
  switch (segment.kind) {
    case 'url':
      return /^https?:\/\//.test(segment.href);
    case 'tracked-link':
      return true;
    case 'emphasis':
      return segment.children.some(isLinkSegment);
    default:
      return false;
  }
};

export function messageHasLink(content: string | null | undefined): boolean {
  if (!content) return false;
  if (!LINK_HINTS.some((hint) => content.includes(hint))) return false;
  return segmentText(content).some(isLinkSegment);
}

/** Le prédicat du compteur : un message de localisation ne compte jamais comme un lien. */
export function isLinkMessageStat(content: string | null | undefined, messageType?: string | null): boolean {
  return messageType !== 'location' && messageHasLink(content);
}
