import type { Block, ContentPage, Section } from './type';

/**
 * LE TEXTE LU D'UNE PAGE INSTITUTIONNELLE — ce qu'un lecteur trouve, bloc par
 * bloc, sans le rendu. Les témoins des textes légaux (âge, carnet d'adresses,
 * sous-traitants, sécurité des enfants) lisent ce qu'une page DIT ; chacun
 * réécrivait cette projection, et une jumelle qui oublierait un genre de bloc
 * ferait verdir un témoin sur un texte qu'elle ne lit pas. Le `switch` est
 * exhaustif pour la même raison que celui de `page.tsx`.
 */
export const blockText = (block: Block): string => {
  switch (block.kind) {
    case 'paragraphes':
      return block.body.join(' ');
    case 'list':
      return block.items.join(' ');
    case 'questions':
      return block.items.map((item) => `${item.question} ${item.answer}`).join(' ');
    case 'accent':
      return block.body;
    case 'encadre':
      return block.rows.map((row) => row.text).join(' ');
    case 'cartes':
      return block.cards.map((card) => [card.title, card.body ?? '', ...(card.items ?? [])].join(' ')).join(' ');
    case 'mee':
      return block.views.map((view) => view.caption).join(' ');
  }
};

export const sectionText = (section: Section): string => [section.title, ...section.blocks.map(blockText)].join(' ');

const contactText = (page: ContentPage): readonly string[] =>
  (page.contact ?? []).map((card) => [card.title, ...(card.rows ?? []), card.action?.label ?? ''].join(' '));

export const pageText = (page: ContentPage): string =>
  [page.title, page.hero ?? '', ...contactText(page), ...page.sections.map(sectionText)].join(' ');

/**
 * L'ANCRE D'UNE SECTION (#21170) — son titre sans accents ni ponctuation :
 * `/privacy#age-et-mineurs` se lit, se partage et survit à un changement de
 * mise en page. Le sommaire et la section la lisent ici, jamais chacun la sienne.
 */
export const sectionId = (title: string): string =>
  title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** 220 mots par minute, la vitesse de lecture courante d'un texte suivi. */
const WORDS_PER_MINUTE = 220;

/** La durée de lecture annoncée sous le titre, comptée sur ce que la page DIT, à la minute supérieure. */
export const readingMinutes = (page: ContentPage): number =>
  Math.max(1, Math.ceil(pageText(page).split(/\s+/).filter(Boolean).length / WORDS_PER_MINUTE));
