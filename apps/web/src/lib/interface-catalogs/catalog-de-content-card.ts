import type { ContentCardCatalogSlice } from './catalog-fr-content-card';

/** La carte d'un contenu (#19334) — voir `catalog-fr-content-card.ts`. */
const deContentCard = {
  'content.card.loading': 'Inhalt wird geladen',
  'content.card.unavailable': 'Dieser Inhalt ist nicht mehr verfügbar',
  'content.card.copyLink': 'Link kopieren',
  'content.card.open': 'Öffnen',
  'content.card.of.post': 'Beitrag von {author}',
  'content.card.of.story': 'Story von {author}',
  'content.card.slideshow': 'Diashow',
  'content.card.slideshow.page': 'Seite {index} von {count}',
  'content.card.like': 'Gefällt mir',
  'content.card.favorite': 'Favorit',
  'content.card.viewed': 'von dir gesehen',
  'content.card.viewers': 'Sehen, wer es gesehen hat',
} satisfies ContentCardCatalogSlice;

export default deContentCard;
