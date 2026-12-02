import type { ContentPage } from './type';

/**
 * « Contact » — le contenu de `legacy-web-final:apps/web/locales/fr/contact.json`, mot pour mot.
 *
 * DEUX ÉCARTS AVEC LE LEGACY, tous deux assumés :
 *
 *   1. La deuxième carte du legacy est intitulée `t('title')` — « Contactez-nous »,
 *      c'est-à-dire le titre de la PAGE, répété en titre de section. Deux
 *      en-têtes portant le même texte donnent à un lecteur d'écran deux repères
 *      indiscernables. La section prend donc pour titre `email.label`, une
 *      chaîne du même catalogue, qui DIT ce que la section contient.
 *   2. L'adresse e-mail est un lien `mailto:`. Le legacy la rend en texte nu :
 *      la joindre y demande de la sélectionner et de la recopier — deux gestes
 *      de trop sur le chemin nominal d'une page dont c'est l'unique objet.
 *
 *   3. (#21170, planche vitrine § 7) La page tient en TROIS CARTES qui
 *      agissent d'un toucher — écrire, lire l'aide, trouver l'adresse — et la
 *      disponibilité se dit en une ligne sous le titre. La section « Comment
 *      nous rejoindre » (train, métro, bus, Roissybus, voiture) l'a quittée,
 *      par décision du porteur du 2026-11-30 : personne ne se déplace pour
 *      écrire à une messagerie. L'adresse, l'e-mail et la disponibilité
 *      restent mot pour mot.
 *
 * `cta.collaborate` et `cta.learnMore` n'entrent pas : la page legacy ne les
 * rend pas non plus, et ils n'ont aucune destination.
 */
export const PAGE_CONTACT: ContentPage = {
  title: 'Contactez-nous',
  hero: "Nous sommes là pour vous aider. N'hésitez pas à nous contacter pour toute question ou suggestion.",
  mention: 'Du lundi au vendredi, 9h00 - 18h00 (heure de Paris)',
  description: "Nous sommes là pour vous aider. N'hésitez pas à nous contacter pour toute question ou suggestion.",
  mee: { sticker: 'mee-lettre', caption: 'Mee porte votre message jusqu’à nous. Nous répondons à chacun, dans la langue de votre choix.' },
  contact: [
    { icon: 'write', title: 'Nous écrire', action: { label: 'contact@meeshy.me', href: 'mailto:contact@meeshy.me' } },
    { icon: 'help', title: 'Aide et FAQ', action: { label: 'Ouvrir l’aide', href: '/help' } },
    {
      icon: 'address',
      title: 'Adresse',
      rows: ['Meeshy Inc.', 'Bâtiment A, 3ème étage', '12 Rue de la Paix', '75002 Paris, France'],
    },
  ],
  sections: [],
  run: {
    title: 'Liens utiles',
    links: [
      { label: 'À propos', href: '/about' },
      { label: 'Partenaires', href: '/partners' },
      { label: 'Sécurité des enfants', href: '/child-safety' },
    ],
  },
};
