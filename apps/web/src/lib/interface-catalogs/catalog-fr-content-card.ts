/**
 * LA CARTE D'UN CONTENU (#19334, parapluie #19331) — tranche du catalogue : la
 * carte vivante d'un lien Meeshy vers une publication, un réel, une story ou
 * une humeur, sous le texte d'une bulle ou d'une publication. Chaque langue
 * RÉPAND la sienne dans son catalogue (motif `catalog-fr-conversation-card.ts`).
 *
 * Ce qui se dit déjà ailleurs n'est pas redit : les noms des types
 * (`post.detail.title`, `feed.post.reel.chip`, `feed.post.repost.embed.story`,
 * `message.mood.label`), « Réel de X » (`feed.post.reel.of`), « Humeur de X »
 * (`mood.peek.title`) et le compte des vues (`story.views.count.*`).
 */
const frContentCard = {
  'content.card.loading': 'Chargement du contenu',
  'content.card.unavailable': 'Ce contenu n’est plus disponible',
  'content.card.copyLink': 'Copier le lien',
  'content.card.open': 'Ouvrir',
  'content.card.of.post': 'Publication de {author}',
  'content.card.of.story': 'Story de {author}',
  'content.card.slideshow': 'Diaporama',
  'content.card.slideshow.page': 'Page {index} sur {count}',
  'content.card.like': 'J’aime',
  'content.card.favorite': 'Favori',
  'content.card.viewed': 'vue par vous',
  'content.card.viewers': 'Voir qui l’a vue',
} as const;

export type ContentCardCatalogSlice = Readonly<Record<keyof typeof frContentCard, string>>;

export default frContentCard;
