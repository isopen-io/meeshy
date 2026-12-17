import type { ContentPage } from './type';

export const PAGE_MINORS: ContentPage = {
  title: 'Mineurs sur Meeshy',
  hero: "Meeshy est ouvert à partir de 13 ans. Cette page dit, pour les 13 à 17 ans et pour leurs parents, les règles d'usage, ce que nous faisons des données et comment faire fermer un compte.",
  mention: 'Dernière mise à jour : 15 décembre 2026',
  description:
    "Meeshy à partir de 13 ans : l'accord des parents, les règles de contenu et de contact, le signalement, les données des mineurs et la marche à suivre pour un parent qui demande la fermeture d'un compte.",
  sections: [
    {
      title: 'Âge et accord des parents',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Meeshy est réservé aux personnes de 13 ans et plus. Si vous avez moins de 13 ans, vous ne pouvez ni créer de compte ni utiliser le service.",
            "De 13 à 17 ans, vous utilisez Meeshy avec l'accord de l'un de vos parents ou de votre représentant légal. Demandez-le avant de créer votre compte, et lisez cette page avec lui.",
            "Meeshy ne contrôle pas l'âge à l'inscription et ne demande aucun justificatif : en créant un compte, vous déclarez avoir au moins 13 ans et, si vous êtes mineur, avoir cet accord. Déclarer votre date de naissance reste facultatif.",
            "Dans certains pays, la loi demande l'accord d'un parent jusqu'à un âge plus élevé pour certains usages de vos données : jusqu'à 15 ans en France.",
          ],
        },
      ],
    },
    {
      title: 'Ce qui change avant 18 ans',
      blocks: [
        {
          kind: 'paragraphes',
          body: ['Certaines fonctions tiennent compte de la date de naissance que vous déclarez :'],
        },
        {
          kind: 'list',
          items: [
            "Meeshy Global, l'espace ouvert à tous : de 13 à 17 ans, vous pouvez y lire les messages sans pouvoir y écrire",
            'Le clonage de votre voix est réservé aux personnes de 18 ans et plus',
            'Les partages de bien-être avec vos proches (sommeil, activité, « Je ne me sens pas bien ») ne s’ouvrent qu’à partir de 15 ans',
          ],
        },
      ],
    },
    {
      title: 'Contenus et contacts',
      blocks: [
        {
          kind: 'paragraphes',
          body: ["Les règles sont celles de tous les utilisateurs : ni contenu illégal, ni harcèlement, ni menace. S'y ajoutent quelques règles de prudence :"],
        },
        {
          kind: 'list',
          items: [
            "N'envoyez pas de photo ou de vidéo intime, même à quelqu'un que vous connaissez",
            'Ne donnez ni votre adresse, ni votre école, ni vos mots de passe à une personne rencontrée en ligne',
            "N'acceptez en contact que des personnes que vous connaissez : vous pouvez refuser une demande, quitter une conversation et bloquer quelqu'un à tout moment",
            'Si un adulte vous demande des photos, un secret ou un rendez-vous : ne répondez pas, bloquez-le, signalez-le et parlez-en à un adulte de confiance',
          ],
        },
        {
          kind: 'accent',
          body: "Solliciter un mineur à des fins sexuelles est interdit sur Meeshy : le compte est fermé et signalé aux autorités. Voir nos Normes de sécurité des enfants.",
        },
      ],
    },
    {
      title: 'Signaler et se faire aider',
      blocks: [
        {
          kind: 'list',
          items: [
            'Un message : appui long sur le message, « Plus… », puis « Signaler ».',
            'Un compte : depuis la fiche de la personne, « Signaler ».',
            'Une publication ou un commentaire : depuis son menu, « Signaler ».',
          ],
        },
        {
          kind: 'paragraphes',
          body: ["Le blocage est immédiat et ne prévient pas la personne bloquée. Vous pouvez aussi nous écrire, même sans compte :"],
        },
        {
          kind: 'encadre',
          rows: [{ text: 'safety@meeshy.me', href: 'mailto:safety@meeshy.me' }],
        },
        {
          kind: 'paragraphes',
          body: [
            "En cas de danger, appelez d'abord les secours : le 17 ou le 112 en France, ou le numéro d'urgence de votre pays. En France, le 3018 (harcèlement et violences en ligne) et le 119 (enfance en danger) écoutent gratuitement les jeunes et leurs parents.",
          ],
        },
      ],
    },
    {
      title: 'Vos données',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Vos données sont traitées comme celles de tous les utilisateurs, selon notre politique de confidentialité. Meeshy ne les vend pas et ne s'en sert pas pour de la publicité.",
            "Votre date de naissance, si vous la déclarez, sert uniquement à calculer votre tranche d'âge.",
            'Vous pouvez consulter, corriger, exporter et supprimer vos données, et supprimer votre compte, depuis vos réglages ou en nous écrivant. Votre parent ou votre représentant légal peut le demander pour vous.',
          ],
        },
      ],
    },
    {
      title: 'Parents : faire fermer un compte',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Vous êtes le parent ou le représentant légal d'un mineur qui utilise Meeshy sans votre accord, ou vous souhaitez que son compte soit fermé : écrivez-nous en indiquant son nom d'utilisateur et votre lien avec lui.",
          ],
        },
        {
          kind: 'encadre',
          rows: [{ text: 'privacy@meeshy.me', href: 'mailto:privacy@meeshy.me' }],
        },
        {
          kind: 'paragraphes',
          body: [
            "Nous pouvons vous demander de quoi vérifier que vous êtes bien son représentant légal. Nous vous répondons dans un délai d'un mois ; le compte est alors fermé et ses données sont supprimées dans les conditions de notre politique de confidentialité.",
            "Si vous pensez qu'un enfant de moins de 13 ans utilise Meeshy, signalez son compte : nous le fermons.",
          ],
        },
      ],
    },
  ],
  run: {
    title: 'Liens utiles',
    links: [
      { label: "Conditions d'utilisation", href: '/terms' },
      { label: 'Politique de confidentialité', href: '/privacy' },
      { label: 'Sécurité des enfants', href: '/child-safety' },
      { label: 'Contact', href: '/contact' },
    ],
  },
};
