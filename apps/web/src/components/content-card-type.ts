import type { ContentKind } from '@meeshy/shared/utils/content-link';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

import type { GlyphShape } from './glyph';
import { GLYPHS } from './glyphs';
import { CONTENT_CARD_GLYPHS } from './glyphs-content-card';

/** LES QUATRE SORTES D'UNE PUBLICATION, telles que ses cartes les disent — en conversation (#21165) comme sur une scène (#26806). Mêmes mots que le reste de l'application. */
export const TYPE_LABEL = {
  POST: 'post.detail.title',
  REEL: 'feed.post.reel.chip',
  STORY: 'feed.post.repost.embed.story',
  STATUS: 'message.mood.label',
} as const satisfies Record<ContentKind, string>;

/** Mêmes icônes : celles de la feuille d'envoi, et la face des humeurs. */
export const TYPE_GLYPH: Readonly<Record<ContentKind, GlyphShape>> = {
  POST: CONTENT_CARD_GLYPHS.article,
  REEL: CONTENT_CARD_GLYPHS.filmStrip,
  STORY: CONTENT_CARD_GLYPHS.circleDashed,
  STATUS: GLYPHS.smiley,
};

/** « Réel de X », « Humeur de X » se disent déjà ailleurs : les mêmes clés. */
const HEAD_OF: Readonly<Record<ContentKind, (language: InterfaceLanguage, author: string) => string>> = {
  POST: (language, author) => translate(language, 'content.card.of.post', { author }),
  REEL: (language, author) => translate(language, 'feed.post.reel.of', { author }),
  STORY: (language, author) => translate(language, 'content.card.of.story', { author }),
  STATUS: (language, author) => translate(language, 'mood.peek.title', { name: author }),
};

/** Le nom accessible d'une carte : « Réel de X », ou la seule sorte quand l'auteur est inconnu. */
export const contentHeadOf = (kind: ContentKind, language: InterfaceLanguage, author: string): string =>
  author === '' ? translate(language, TYPE_LABEL[kind]) : HEAD_OF[kind](language, author);

/** « 1 vue », « 12 vues » — la phrase du lecteur de story, la même partout. */
export const contentViewsOf = (count: number, language: InterfaceLanguage): string =>
  translate(language, count === 1 ? 'story.views.count.one' : 'story.views.count.other', { count: String(count) });
