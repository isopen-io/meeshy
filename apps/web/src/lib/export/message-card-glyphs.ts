import { GLYPHS } from '@/components/glyphs';
import { CONTENT_CARD_GLYPHS } from '@/components/glyphs-content-card';
import { EXPORT_CARD_GLYPHS } from '@/components/glyphs-export-card';

import type { CardGlyphId } from './message-card-ops';

/** Les glyphes que la carte peint — ceux de la carte de contenu, tels quels. */
const BODIES: Readonly<Record<CardGlyphId, string>> = {
  post: CONTENT_CARD_GLYPHS.article.body,
  reel: CONTENT_CARD_GLYPHS.filmStrip.body,
  story: CONTENT_CARD_GLYPHS.circleDashed.body,
  mood: GLYPHS.smiley.body,
  comment: EXPORT_CARD_GLYPHS.chatCircle.body,
  likes: CONTENT_CARD_GLYPHS.heartFill.body,
  favorites: CONTENT_CARD_GLYPHS.bookmarkFill.body,
};

const read = new Map<CardGlyphId, Path2D>();

/** Le tracé d'un glyphe, dans une boîte de 256 — `null` sans `Path2D`. */
export function glyphPathOf(glyph: CardGlyphId): Path2D | null {
  const known = read.get(glyph);
  if (known !== undefined) return known;
  if (typeof Path2D === 'undefined') return null;
  const path = new Path2D([...BODIES[glyph].matchAll(/ d="([^"]+)"/g)].map((found) => found[1]).join(' '));
  read.set(glyph, path);
  return path;
}
