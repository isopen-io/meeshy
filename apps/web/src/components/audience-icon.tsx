import { RELATION_LEVEL_PRESENTATION, postCircleAudienceFloor } from '@meeshy/shared/utils/relation-levels';

import type { StudioAudience } from '@/lib/stories/publication-audience';

import { GlyphSvg, type GlyphShape } from './glyph';
import { GLYPHS } from './glyphs';
import { STORY_AUDIENCE_GLYPHS } from './glyphs-story-audience';

/**
 * **LE GLYPHE DE CHAQUE AUDIENCE CHOISISSABLE** — miroir de
 * `PostVisibility.icon` (`PostVisibility.swift:22-31`). `users` et `lock`
 * viennent du SOCLE, déjà payé avant le premier pixel ; `globe` et
 * `usersThree` du jeu de la pastille (`scripts/extract-glyphs.mjs`). La
 * feuille l'ÉTEND des deux modes nominatifs, qu'elle seule peint
 * (`story-compose-audience-sheet.tsx`) — jamais une seconde table.
 */
export const CHOOSABLE_AUDIENCE_GLYPH = {
  PUBLIC: STORY_AUDIENCE_GLYPHS.globe,
  COMMUNITY: STORY_AUDIENCE_GLYPHS.usersThree,
  FRIENDS: GLYPHS.users,
  PRIVATE: GLYPHS.lock,
} as const satisfies Readonly<Record<string, GlyphShape>>;

/**
 * **L'ICÔNE D'UNE AUDIENCE** — un glyphe pour les audiences historiques, l'icône
 * PARTAGÉE du cercle pour Connaissances, Proches et Sang (`RELATION_LEVEL_PRESENTATION`,
 * 👋 🔥 🩸 : la même que « Mes cercles » et `GET /relations/config`), le cadenas
 * pour une audience servie qu'on ne sait pas lire. Les deux modes nominatifs ont
 * leur glyphe dans la feuille, seule à les peindre ; la pastille d'une
 * publication rouverte nominative montre la personne seule.
 */
export function AudienceIcon({ visibility, size, nominal }: { readonly visibility: StudioAudience | 'RESTRICTED'; readonly size: number; readonly nominal?: GlyphShape }) {
  const circle = postCircleAudienceFloor(visibility);
  if (circle !== null) {
    return (
      <span aria-hidden="true" data-audience-icon={visibility} className="inline-grid shrink-0 place-items-center leading-none" style={{ width: size, height: size, fontSize: size * 0.85 }}>
        {RELATION_LEVEL_PRESENTATION[circle].icon}
      </span>
    );
  }
  const glyph =
    visibility === 'EXCEPT' || visibility === 'ONLY' ? (nominal ?? GLYPHS.user) : visibility === 'RESTRICTED' ? GLYPHS.lock : CHOOSABLE_AUDIENCE_GLYPH[visibility as keyof typeof CHOOSABLE_AUDIENCE_GLYPH];
  return <GlyphSvg glyph={glyph} size={size} className="shrink-0" />;
}
