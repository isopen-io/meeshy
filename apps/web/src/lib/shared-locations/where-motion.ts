import type { MotionMode } from '@meeshy/shared/types/motion';
import type { SharedLocationMotion } from '@meeshy/shared/types/shared-location-constants';

import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { shownMotion, SHOWN_MOTION_KEY, type DrawnMotion } from '@/lib/map/unified-map-people';

/**
 * **COMMENT LA PERSONNE SE DÉPLACE, SUR SA MINI-CARTE** (#23521, iso #23520) — seulement ce qui est SERVI, par deux
 * voies qui ont chacune leur loi côté passerelle : le mode d'un Sang (`motion:updated`, accord par personne), déjà
 * rédigé avec sa durée (« Immobile depuis 12 min ») et prioritaire ; sinon le déplacement que le partage porte à la
 * précision exacte, frais et dessiné, dit avec le mot de la fiche de la carte. Rien d'autre ne se déduit ici.
 *
 * `served` est le mode tel que servi ; `glyph`, son dessin (`MotionGlyph`) : courir se dessine comme marcher.
 */
export type WhereMotion = { readonly served: MotionMode | DrawnMotion; readonly glyph: MotionMode; readonly text: string };

const GLYPH_OF: Readonly<Record<DrawnMotion, MotionMode>> = { walking: 'walking', running: 'walking', cycling: 'cycling', automotive: 'automotive' };

export function whereMotionOf({
  language,
  headline,
  location,
  now,
}: {
  readonly language: InterfaceLanguage;
  readonly headline: { readonly mode: MotionMode; readonly text: string } | undefined;
  readonly location: { readonly motion?: SharedLocationMotion; readonly updatedAt: string };
  readonly now: number;
}): WhereMotion | null {
  if (headline !== undefined) return { served: headline.mode, glyph: headline.mode, text: headline.text };
  const drawn = shownMotion({ motion: location.motion, updatedAt: location.updatedAt, now });
  return drawn === null ? null : { served: drawn, glyph: GLYPH_OF[drawn], text: translateCircles(language, SHOWN_MOTION_KEY[drawn]) };
}
