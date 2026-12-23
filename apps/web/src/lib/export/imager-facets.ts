import type { CardMediaArrangement, CardMediaLayout } from './message-card-arrangement';
import type { CardLinkForm } from './imager-link';

/**
 * **CE QUE L'ATELIER OFFRE À RÉGLER** (#25964) — LOI PURE à trois miroirs,
 * contrat `docs/product/imager-vue-finale.md`, vecteurs
 * `packages/shared/fixtures/imager/facets.vectors.json`.
 *
 * Cinq sections au plus, et seulement celles que la carte PEINTE justifie ;
 * dans une section, les facettes qui ont un effet. Les faits décrivent la carte
 * telle qu'elle se peint, éléments masqués déjà retirés : masquer les médias
 * retire donc la section « Médias » sans règle de plus.
 */
export type ImagerSection = 'style' | 'content' | 'media' | 'link' | 'format';

export type ImagerFacet =
  | 'models' | 'palette' | 'backdrop' | 'typeface' | 'connector' | 'decor'
  | 'compose' | 'kind' | 'parts' | 'names' | 'quotedName' | 'signature' | 'language'
  | 'mediaPlace' | 'arrangement' | 'pick' | 'framing' | 'sound' | 'clip'
  | 'linkForm' | 'linkPlace'
  | 'aspect' | 'header' | 'tilt' | 'scroll';

export type ImagerFacts = {
  readonly composes: boolean;
  /** La carte montre une publication ou un commentaire : elle a un type à dire. */
  readonly publication: boolean;
  readonly quote: boolean;
  /** Un titre ou une date est peint. */
  readonly header: boolean;
  readonly names: boolean;
  /** Les visuels GARDÉS avec la réponse — jamais le média de tête d'un commentaire. */
  readonly visuals: number;
  /** Les visuels retirés par « Choix » : la facette reste, pour les remettre. */
  readonly withdrawn: number;
  /** Les visuels recadrés — un sticker s'inscrit en entier et ne se cadre pas. */
  readonly framable: number;
  readonly audio: number;
  readonly languages: number;
  /** La sortie choisie s'anime (GIF ou vidéo). */
  readonly moving: boolean;
  /** Le texte défile dans la sortie choisie. */
  readonly scrolls: boolean;
  readonly link: boolean;
  readonly mediaPlace: CardMediaLayout;
  readonly arrangement: CardMediaArrangement;
  readonly linkForm: CardLinkForm;
};

export type ImagerSectionOffer = { readonly section: ImagerSection; readonly facets: readonly ImagerFacet[] };

type Rule = { readonly section: ImagerSection; readonly facet: ImagerFacet; readonly offered: (facts: ImagerFacts) => boolean };

const always = () => true;

const RULES: readonly Rule[] = [
  { section: 'style', facet: 'models', offered: always },
  { section: 'style', facet: 'palette', offered: always },
  { section: 'style', facet: 'backdrop', offered: always },
  { section: 'style', facet: 'typeface', offered: always },
  { section: 'style', facet: 'connector', offered: (facts) => facts.quote },
  { section: 'style', facet: 'decor', offered: always },
  { section: 'content', facet: 'compose', offered: (facts) => facts.composes },
  { section: 'content', facet: 'kind', offered: (facts) => facts.publication },
  { section: 'content', facet: 'parts', offered: always },
  { section: 'content', facet: 'names', offered: always },
  { section: 'content', facet: 'quotedName', offered: (facts) => facts.quote },
  { section: 'content', facet: 'signature', offered: (facts) => facts.names },
  { section: 'content', facet: 'language', offered: (facts) => facts.languages > 1 },
  { section: 'media', facet: 'mediaPlace', offered: (facts) => facts.visuals + facts.audio > 0 },
  { section: 'media', facet: 'arrangement', offered: (facts) => facts.visuals > 1 && facts.mediaPlace !== 'backdrop' },
  { section: 'media', facet: 'pick', offered: (facts) => facts.visuals + facts.withdrawn > 1 },
  { section: 'media', facet: 'framing', offered: (facts) => facts.framable > 0 },
  { section: 'media', facet: 'sound', offered: (facts) => facts.audio > 0 },
  { section: 'media', facet: 'clip', offered: (facts) => facts.moving && facts.visuals + facts.audio > 0 },
  { section: 'link', facet: 'linkForm', offered: (facts) => facts.link },
  { section: 'link', facet: 'linkPlace', offered: (facts) => facts.link && facts.linkForm !== 'text' },
  { section: 'format', facet: 'aspect', offered: always },
  { section: 'format', facet: 'header', offered: (facts) => facts.header },
  { section: 'format', facet: 'tilt', offered: always },
  { section: 'format', facet: 'scroll', offered: (facts) => facts.scrolls },
];

const SECTIONS: readonly ImagerSection[] = ['style', 'content', 'media', 'link', 'format'];

export const FIRST_FACET: ImagerFacet = 'models';

export const sectionOf = (facet: ImagerFacet): ImagerSection => RULES.find((rule) => rule.facet === facet)?.section ?? 'style';

export function imagerSections(facts: ImagerFacts): readonly ImagerSectionOffer[] {
  return SECTIONS.map((section) => ({
    section,
    facets: RULES.filter((rule) => rule.section === section && rule.offered(facts)).map((rule) => rule.facet),
  })).filter((offer) => offer.facets.length > 0);
}

/** La facette qui reste ouverte quand la carte change : la même, sinon la première de sa section, sinon les modèles. */
export function settledFacet(current: ImagerFacet, facts: ImagerFacts): ImagerFacet {
  const home = imagerSections(facts).find((offer) => offer.section === sectionOf(current));
  if (home === undefined) return FIRST_FACET;
  return home.facets.includes(current) ? current : (home.facets[0] ?? FIRST_FACET);
}

/** Les parties de la carte qu'un toucher désigne. */
export type ImagerTouch = 'background' | 'header' | 'quote' | 'connector' | 'reply' | 'replies' | 'media' | 'transcript' | 'link' | 'kind' | 'author' | 'quotedAuthor';

const wantedBy = (part: ImagerTouch, facts: ImagerFacts): ImagerFacet => {
  switch (part) {
    case 'background':
      return facts.mediaPlace === 'backdrop' && facts.framable > 0 ? 'framing' : 'palette';
    case 'header':
      return 'header';
    case 'quote':
    case 'reply':
    case 'replies':
      return 'typeface';
    case 'connector':
      return 'connector';
    case 'media':
      return facts.framable > 0 ? 'framing' : facts.visuals > 0 ? 'mediaPlace' : 'sound';
    case 'transcript':
      return 'sound';
    case 'link':
      return 'linkForm';
    case 'kind':
      return 'kind';
    case 'author':
      return 'names';
    case 'quotedAuthor':
      return 'quotedName';
  }
};

/** Toucher une partie de la carte ouvre la facette qui la règle. */
export const facetOfTouch = (part: ImagerTouch, facts: ImagerFacts): ImagerFacet => settledFacet(wantedBy(part, facts), facts);
