import type { ContentCardCatalogSlice } from './catalog-fr-content-card';

/** La carte d'un contenu (#19334) — voir `catalog-fr-content-card.ts`. */
const esContentCard = {
  'content.card.loading': 'Cargando el contenido',
  'content.card.unavailable': 'Este contenido ya no está disponible',
  'content.card.copyLink': 'Copiar enlace',
  'content.card.open': 'Abrir',
  'content.card.of.post': 'Publicación de {author}',
  'content.card.of.story': 'Historia de {author}',
  'content.card.slideshow': 'Presentación',
  'content.card.slideshow.page': 'Página {index} de {count}',
  'content.card.like': 'Me gusta',
  'content.card.favorite': 'Favorito',
  'content.card.viewed': 'vista por ti',
  'content.card.viewers': 'Ver quién la vio',
} satisfies ContentCardCatalogSlice;

export default esContentCard;
