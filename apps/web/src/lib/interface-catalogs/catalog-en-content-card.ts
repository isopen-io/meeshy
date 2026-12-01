import type { ContentCardCatalogSlice } from './catalog-fr-content-card';

/** La carte d'un contenu (#19334) — voir `catalog-fr-content-card.ts`. */
const enContentCard = {
  'content.card.loading': 'Loading the content',
  'content.card.unavailable': 'This content is no longer available',
  'content.card.copyLink': 'Copy link',
  'content.card.open': 'Open',
  'content.card.of.post': 'Post by {author}',
  'content.card.of.story': 'Story by {author}',
  'content.card.slideshow': 'Slideshow',
  'content.card.slideshow.page': 'Page {index} of {count}',
  'content.card.like': 'Like',
  'content.card.favorite': 'Favorite',
  'content.card.viewed': 'viewed by you',
  'content.card.viewers': 'See who viewed it',
} satisfies ContentCardCatalogSlice;

export default enContentCard;
