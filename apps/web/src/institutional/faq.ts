import type { ContentPage } from './type';

/**
 * « FAQ » — la seconde adresse que l'app PUBLIÉE ouvre (#7287).
 *
 * `SupportView.swift:65` vise `https://meeshy.me/faq`, juste sous « Centre
 * d'aide ». Même contrainte : le lien est dans le binaire distribué.
 *
 * ORIENTÉE QUESTION, là où `/help` est orientée GESTE — voir le doc-comment de
 * `help.ts` pour la raison. Chaque thème porte des QUESTIONS, rendues en volets
 * `<details>` (#21170, planche vitrine § 6) : sur un téléphone, on balaie les
 * questions et on déplie celle qu'on cherche, au lieu de faire défiler
 * vingt-quatre réponses ouvertes. Chaque réponse a son ancre.
 *
 * LES RÉPONSES ENGAGENT. Ce document est public et lu par des gens qui ont un
 * problème : une réponse approximative sur le chiffrement ou sur la suppression
 * d'un compte coûte plus cher que pas de réponse du tout. Ce qui est écrit ici
 * est ce que le produit FAIT — pas ce qu'il prévoit de faire.
 *
 * FRANÇAIS SEUL, comme ses six voisines (suivi ouvert pour les six autres
 * langues).
 */
export const PAGE_FAQ: ContentPage = {
  title: 'Questions fréquentes',
  hero: 'Les questions qui reviennent le plus souvent, avec des réponses courtes.',
  description:
    'Questions fréquentes sur Meeshy : traduction automatique, langues, messages vocaux, confidentialité, compte et facturation.',
  mee: { sticker: 'meo-quoi', caption: 'Une question ? Meo aussi en avait. Les réponses sont ici.' },
  sections: [
    {
      title: 'La traduction',
      blocks: [
        {
          kind: 'questions',
          items: [
            {
              question: 'Dois-je activer la traduction ?',
              answer: "Non. Elle est active par défaut et s'applique à tout : messages, transcriptions de vocaux, publications. Vous n'avez qu'à indiquer dans quelle langue vous voulez lire.",
            },
            {
              question: 'Qui traduit mes messages ?',
              answer: 'Nos propres serveurs, avec nos modèles. Vos messages ne sont pas envoyés à un service de traduction tiers — c’est la raison pour laquelle nous ne nous appuyons pas sur une API externe.',
            },
            {
              question: 'La traduction est-elle parfaite ?',
              answer: "Non, aucune ne l'est. Elle est bonne sur les échanges courants et se trompe parfois sur l'ironie, l'argot ou un terme très spécialisé. L'original reste accessible d'un appui long, et c'est lui qui fait foi.",
            },
            {
              question: 'Puis-je voir le message original ?',
              answer: 'Oui, par un appui long sur le message. Vous pouvez aussi afficher une autre langue parmi celles qui sont disponibles.',
            },
          ],
        },
      ],
    },
    {
      title: 'Les langues',
      blocks: [
        {
          kind: 'questions',
          items: [
            {
              question: 'Combien de langues sont prises en charge ?',
              answer: '76 langues, dont un grand nombre de langues africaines, asiatiques et autochtones que les services grand public ignorent.',
            },
            {
              question: "Pourquoi l'app n'est-elle pas dans la langue de mon téléphone ?",
              answer: "Parce que vos réglages Meeshy priment sur ceux de l'appareil. Un francophone qui a un téléphone en anglais continue de lire en français. La langue de l'appareil n'intervient que si aucune de vos langues n'est disponible.",
            },
            {
              question: 'Puis-je lire dans une langue et écrire dans une autre ?',
              answer: "Oui. Écrivez dans la langue qui vous vient ; Meeshy la détecte et traduit pour chaque lecteur dans SA langue. Vous n'avez jamais à choisir la langue du destinataire.",
            },
            {
              question: 'Et dans un groupe où chacun parle une langue différente ?',
              answer: "C'est le cas nominal : chaque membre lit le même message dans sa propre langue. Rien de particulier à régler.",
            },
          ],
        },
      ],
    },
    {
      title: 'Les messages vocaux',
      blocks: [
        {
          kind: 'questions',
          items: [
            {
              question: 'Un vocal est-il traduit lui aussi ?',
              answer: "Oui, et deux fois : il est transcrit puis la transcription est traduite, et une piste audio est générée dans votre langue. Vous pouvez donc le LIRE ou l'ÉCOUTER dans votre langue.",
            },
            {
              question: 'Puis-je entendre la voix originale ?',
              answer: 'Oui. Le bouton de langue sous le vocal bascule entre la piste traduite et l’enregistrement original.',
            },
            {
              question: 'Pourquoi la transcription met-elle quelques secondes ?',
              answer: "Les trois étapes sont calculées à l'arrivée du message. Le vocal original, lui, est écoutable immédiatement — vous n'attendez jamais pour l'entendre.",
            },
          ],
        },
      ],
    },
    {
      title: 'Confidentialité et sécurité',
      blocks: [
        {
          kind: 'questions',
          items: [
            {
              question: 'Mes conversations sont-elles chiffrées ?',
              answer: 'Oui, si vous le choisissez. Le chiffrement de bout en bout s’active conversation par conversation et ne se défait pas. Dans une conversation où il est activé, Meeshy ne peut pas lire vos messages : la traduction se fait sur votre appareil, et les fonctions qui demandent à nos serveurs de lire le contenu sont absentes.',
            },
            {
              question: 'Vendez-vous mes données ?',
              answer: 'Non. Nous ne vendons ni ne cédons vos données, et nous ne les utilisons pas pour de la publicité ciblée. Le détail figure dans notre politique de confidentialité.',
            },
            {
              question: "Qu'est-ce qu'un message à vue unique ?",
              answer: "Un message qui n'est consultable qu'une fois. Son contenu n'apparaît pas non plus dans les notifications — ni le texte, ni l'image, ni la transcription d'un vocal.",
            },
            {
              question: 'Comment bloquer ou signaler quelqu’un ?',
              answer: "Depuis sa fiche, ou par un appui long sur l'un de ses messages. Le blocage prend effet immédiatement et la personne n'en est pas informée.",
            },
          ],
        },
      ],
    },
    {
      title: 'Le compte',
      blocks: [
        {
          kind: 'questions',
          items: [
            {
              question: 'Meeshy est-il payant ?',
              answer: "L'application et la traduction sont gratuites à l'usage. Aucune carte bancaire n'est demandée pour créer un compte.",
            },
            {
              question: 'Puis-je utiliser Meeshy sans créer de compte ?',
              answer: "Oui, sur invitation : un lien de partage ouvre une conversation sans compte. Les autres écrans — le fil, les communautés, vos réglages — en demandent un.",
            },
            {
              question: "J'ai oublié mon mot de passe.",
              answer: "Depuis l'écran de connexion, « Mot de passe oublié » envoie un lien à votre adresse e-mail. Vous pouvez aussi vous connecter directement par un lien magique, sans mot de passe.",
            },
            {
              question: 'Comment récupérer une copie de mes données ?',
              answer: 'Réglages › Exporter mes données. Nous vous envoyons une archive de ce que votre compte contient.',
            },
            {
              question: 'Comment supprimer mon compte ?',
              answer: 'Réglages › Supprimer le compte. La suppression est définitive : exportez vos données avant si vous voulez en garder une trace.',
            },
          ],
        },
      ],
    },
    {
      title: 'Votre question n’est pas là ?',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Écrivez-nous. Précisez votre appareil et la version de l'application (Réglages › À propos) : c'est ce qui nous fait gagner un aller-retour.",
          ],
        },
        {
          kind: 'encadre',
          rows: [{ text: 'support@meeshy.me', href: 'mailto:support@meeshy.me' }],
        },
      ],
    },
    {
      title: 'Mee et Meo',
      blocks: [
        {
          kind: 'questions',
          items: [
            {
              question: 'Qui sont Mee et Meo ?',
              answer: 'Les deux mascottes de Meeshy : des colibris jumeaux. Mee porte une plume en boucle et un cœur rubis, Meo une huppe violette et un cœur violet.',
            },
            {
              question: 'Où trouver leurs stickers ?',
              answer: 'Dans une conversation, ouvrez le tiroir des pièces jointes et touchez « Sticker » : les onglets Mee, Meo et Instants suivent « Mes stickers ».',
            },
            {
              question: 'Pourquoi un sticker « à deux » change-t-il d’un onglet à l’autre ?',
              answer: 'Parce que ce n’est pas le même qui fait le geste. Dans l’onglet Mee, c’est Mee qui embrasse et Meo qui rougit ; dans l’onglet Meo, Meo embrasse et Mee s’évanouit.',
            },
            {
              question: 'Les stickers sont-ils animés partout ?',
              answer: 'Ils sont animés sur meeshy.me ; l’application iPhone affiche pour l’instant leur image fixe. Si vous réduisez les animations sur votre appareil, ils restent immobiles.',
            },
          ],
        },
      ],
    },
  ],
  run: {
    title: 'Pour aller plus loin',
    links: [
      { label: "Centre d'aide", href: '/help' },
      { label: 'Nous contacter', href: '/contact' },
      { label: 'Confidentialité', href: '/privacy' },
      { label: 'Sécurité des enfants', href: '/child-safety' },
    ],
  },
};
