import type { ContentPage } from './type';

/**
 * « Conditions d'utilisation » — le contenu de `legacy-web-final:apps/web/locales/fr/terms.json`,
 * mot pour mot, dans l'ordre où la page legacy le rend.
 *
 * `print` N'ENTRE PAS. Le legacy monte un bouton « Imprimer » qui appelle
 * `window.print()` : sur une page v3, qui n'embarque aucun JavaScript
 * applicatif, ce bouton serait INERTE — un contrôle qui existe sans avoir
 * d'effet, ce que la loi 4 interdit. Le geste natif du navigateur
 * (⌘P / Ctrl+P) reste disponible et fait exactement la même chose.
 *
 * `intro` MONTE EN ACCROCHE, et c'est le seul ajout. Le catalogue le porte, la
 * page legacy ne le rend nulle part — un texte écrit puis perdu. Il dit
 * exactement ce qu'une accroche doit dire, et la page en manquait une.
 */
export const PAGE_TERMS: ContentPage = {
  title: "Conditions d'utilisation",
  hero: 'Bienvenue sur Meeshy. En utilisant notre service, vous acceptez les conditions suivantes :',
  mention: 'Dernière mise à jour : 24 décembre 2026',
  description: 'Bienvenue sur Meeshy. En utilisant notre service, vous acceptez les conditions suivantes :',
  mee: { sticker: 'meo-ok', caption: 'Meo a tout lu. L’essentiel tient en quelques règles claires, juste en dessous.' },
  sections: [
    {
      title: 'Acceptation des conditions',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "En utilisant Meeshy, vous acceptez d'être lié par ces conditions d'utilisation. Si vous n'acceptez pas ces conditions, veuillez ne pas utiliser notre service.",
          ],
        },
      ],
    },
    {
      title: 'Description du service',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            'Meeshy est une plateforme de messagerie avec traduction en temps réel qui permet aux utilisateurs de communiquer dans différentes langues.',
          ],
        },
      ],
    },
    {
      title: 'Compte utilisateur',
      blocks: [
        {
          kind: 'paragraphes',
          body: ['Pour utiliser certaines fonctionnalités, vous devez créer un compte :'],
        },
        {
          kind: 'list',
          items: [
            'Maintenir la confidentialité de votre mot de passe',
            'Être responsable de toutes les activités sous votre compte',
            'Notifier immédiatement tout accès non autorisé',
            'Fournir des informations exactes et à jour',
          ],
        },
        {
          kind: 'accent',
          body: "Note : Les utilisateurs anonymes n'ont pas de clé de chiffrement personnelle. Leurs données ne peuvent donc pas être chiffrées au repos. Pour une sécurité maximale, créez un compte utilisateur.",
        },
      ],
    },
    {
      title: 'Inscription et connexion',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "À l'inscription, nous vous demandons votre numéro de téléphone : il sert à vous connecter, à permettre aux personnes qui ont déjà votre numéro de vous retrouver sur Meeshy, et à récupérer votre compte.",
            "Votre adresse e-mail doit être prouvée par le code ou le lien que nous vous envoyons. Tant qu'elle ne l'est pas, votre compte fonctionne normalement pendant 7 jours ; Meeshy vous invite ensuite à la confirmer, et au bout de 28 jours la connexion exige le code. Un compte qui porte un numéro de téléphone n'est jamais bloqué.",
            "Le mot de passe est facultatif : sans lui, vous vous connectez par un code ou un lien reçu par e-mail. Si vous saisissez, à la connexion, une adresse e-mail qui n'a pas encore de compte, un compte est créé pour cette adresse, qui reçoit le code et le lien. Créer un compte, par l'inscription ou de cette façon, vaut acceptation des présentes conditions.",
            "Votre session reste ouverte sur l'appareil tant que vous vous en servez. Elle se ferme d'elle-même après une longue période sans utilisation : 365 jours dans l'application, 30 à 365 jours dans un navigateur selon que vous y restez connecté ou non. Vous pouvez voir vos sessions et les fermer dans vos réglages de sécurité. Un compte garde au plus 10 sessions à la fois, et un appareil jusqu'à 7 comptes connectés.",
          ],
        },
      ],
    },
    {
      title: 'Âge minimum',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Meeshy est réservé aux personnes de 13 ans et plus. Si vous avez moins de 13 ans, vous ne pouvez ni créer de compte ni utiliser le service.",
            "De 13 à 17 ans, vous utilisez Meeshy avec l'accord de l'un de vos parents ou de votre représentant légal, et vous suivez les règles d'usage de la page « Mineurs sur Meeshy ».",
            "Meeshy ne contrôle pas l'âge à l'inscription : en créant un compte, vous déclarez avoir au moins 13 ans.",
            "Déclarer votre date de naissance est facultatif. Une date déclarée n'est enregistrée qu'une fois ; pour la corriger, contactez le support.",
            "Meeshy Global, l'espace ouvert à tous, n'est ouvert en écriture qu'à partir de 18 ans. De 13 à 17 ans, vous pouvez y lire les messages sans pouvoir y écrire, et l'écriture s'ouvre d'elle-même le jour de vos 18 ans.",
          ],
        },
        {
          kind: 'encadre',
          rows: [{ text: 'Mineurs sur Meeshy : règles d’usage et informations pour les parents', href: '/minors' }],
        },
      ],
    },
    {
      title: 'Utilisation acceptable',
      blocks: [
        { kind: 'paragraphes', body: ['Vous acceptez de ne pas utiliser Meeshy pour :'] },
        {
          kind: 'list',
          items: [
            'Publier du contenu illégal, offensant ou nuisible',
            "Publier, demander ou partager tout contenu d’abus ou d’exploitation sexuels d’enfants, ou solliciter un mineur à des fins sexuelles : voir nos Normes de sécurité des enfants",
            'Violer les droits de propriété intellectuelle',
            "Harceler, menacer ou intimider d'autres utilisateurs",
            'Diffuser du spam ou du contenu commercial non sollicité',
            "Tenter d'accéder sans autorisation aux systèmes",
          ],
        },
      ],
    },
    {
      title: 'Contenu utilisateur',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            'Vous conservez la propriété de votre contenu',
            'Vous accordez à Meeshy une licence pour utiliser votre contenu dans le but de fournir le service',
            "En contrepartie, nous nous engageons à créditer l'auteur de tout contenu publié, y compris lorsqu'il est transféré ou republié, partout où son origine peut être tracée. Cet engagement est de moyens : la mention peut être absente ou incomplète si nos systèmes ne conservent pas ce lien, ou si les réglages de confidentialité des personnes concernées, y compris ceux de l'auteur, s'y opposent.",
            'Vous êtes responsable du contenu que vous publiez',
          ],
        },
      ],
    },
    {
      title: 'Localisation des publications',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Par défaut, chaque publication (post, réel, story, statut) est accompagnée de la ville d'où vous la publiez, lorsque votre appareil donne accès à sa position. Seule la ville est enregistrée : la position est ramenée à une zone d'environ 10 km avant d'être conservée, et votre position précise n'est jamais enregistrée.",
            "Cette ville place la publication sur la carte des publications lorsque vous ne lui donnez pas de lieu. Si vous ajoutez une adresse ou un lieu à une publication, c'est ce lieu, exact, qui apparaît sur la carte ; la ville d'origine reste attachée à la publication.",
            "Vous pouvez à tout moment couper « Joindre ma ville à mes publications » dans vos réglages de confidentialité : vos publications suivantes partent alors sans ville.",
          ],
        },
      ],
    },
    {
      title: 'Position partagée avec vos amis',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Quand vous arrêtez de partager votre position en direct avec un ami, il garde sur sa carte la dernière position qu'il a reçue de vous, à la précision que vous lui aviez donnée : sur son appareil seulement, pendant la durée de son cache local, soit 7 jours. Meeshy ne la garde pas sur ses serveurs.",
            "Rien n'est gardé si vous retirez la personne du partage. Cette position est effacée de sa carte si vous passez en mode fantôme, si vous la bloquez, si vous n'êtes plus amis ou si vous la faites descendre de cercle, de Proche à Ami par exemple ; elle ne revient qu'avec un nouveau partage, même après la fin du mode fantôme.",
          ],
        },
      ],
    },
    {
      title: 'Cercle de Sang',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Le Sang est le cercle le plus proche de Meeshy. Vous y entrez à deux, par un accord que chacun donne. Entrer dans un cercle de Sang implique d'accepter toute ouverture et tout partage avec les personnes de ce cercle. Les paragraphes ci-dessous disent ce que cela change, et chaque partage que Meeshy ajoute au Sang est nommé dans ces conditions avant de s'appliquer.",
            "Le mode fantôme ne retient aucune de vos traces dans votre cercle de Sang. Même si vous les avez coupées, une personne de votre Sang reçoit vos accusés de remise, vos accusés de lecture, vos vues de stories, votre présence dans la conversation, votre indicateur de frappe et les médias que vous avez consultés, et vous recevez les siens. Cela vaut quel que soit votre âge.",
            "Si vous masquez votre position, elle est coupée pour tout le monde. Une personne de votre cercle de Sang ne continue de la recevoir que si vous avez accepté, pour elle, tout ce que le Sang ouvre.",
            "Si vous ne voulez pas de ce partage avec une personne, ne rejoignez pas de cercle de Sang avec elle, ou faites-la redescendre de cercle, de Sang à Proche par exemple : vos réglages s'appliquent de nouveau à elle. La bloquer ferme tout.",
            "Personne ne doit vous obliger à entrer dans un cercle de Sang ni à y rester. Si quelqu'un vous y pousse, ou se sert de ce partage pour vous surveiller, faites-le redescendre de cercle et signalez-le. Le Sang n'est pas un lien de parenté : Meeshy ne vérifie ni l'identité des personnes ni le lien entre elles.",
          ],
        },
      ],
    },
    {
      title: 'My Kernel',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "My Kernel est votre coffre privé. Ce que vous y ajoutez est chiffré sur votre appareil avant l'envoi. Ajouter un élément y dépose une copie : l'original reste où il était, avec la protection qu'il avait. Si Meeshy pouvait déjà lire l'original, il le peut toujours.",
            "Meeshy ne reçoit pas votre code et ne peut pas vous le rendre. Si vous l'oubliez, vous ne pourrez plus récupérer le contenu du Kernel. Meeshy voit tout de même que vous avez un Kernel, le nombre d'éléments, leur taille, leur date d'ajout et le dossier où ils sont rangés. Il enregistre aussi les ouvertures et les codes faux, avec l'appareil, l'adresse IP et le lieu approximatif qu'elle indique.",
            "Vous pouvez y garder un média ou, selon votre version de l'application, un message envoyé par quelqu'un d'autre. Cette copie reste dans votre Kernel même si l'original est supprimé ensuite.",
            "Effacer tout le Kernel demande le mot de passe de votre compte et est définitif. Des codes faux répétés mettent le Kernel en pause. Au dixième d'affilée, il est effacé définitivement, sans demander ce mot de passe. Une ouverture interrompue ne compte pas comme un code faux ; des interruptions répétées peuvent imposer une pause.",
          ],
        },
      ],
    },
    {
      title: 'Vocaux et voix',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "En transmettant un audio à une personne, vous lui donnez le droit d'en demander la transcription et la traduction. Meeshy ne vous redemande pas votre accord à chaque demande.",
            "Si vous avez accepté le clonage de votre voix, vous acceptez aussi que vos audios soient traduits avec votre voix, à la demande des personnes à qui vous les transmettez. Sans cet accord, votre voix n'est jamais reproduite.",
            "Vous pouvez retirer l'accord de clonage à tout moment dans les réglages de votre voix ; le retrait vaut pour les traductions demandées ensuite.",
            "Dans une conversation chiffrée de bout en bout, Meeshy ne peut pas lire vos audios : ses serveurs ne les transcrivent pas et ne les traduisent pas.",
          ],
        },
      ],
    },
    {
      title: 'Appels',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Quand les sous-titres d'un appel sont activés, Meeshy garde sur ses serveurs le texte de ce qui a été dit, y compris par les autres personnes de l'appel. Seules les personnes qui ont participé à cet appel peuvent le relire. Sur un téléphone, une copie chiffrée reste aussi sur l'appareil ; elle peut se trouver dans la sauvegarde de l'appareil.",
            "Supprimer la transcription depuis la fiche de l'appel efface la copie de votre appareil, pas celle des serveurs de Meeshy.",
            "Dans une conversation chiffrée de bout en bout, Meeshy ne reçoit pas ce texte : il reste sur votre appareil.",
            "Un appel relie directement les appareils quand c'est possible : les personnes de l'appel peuvent alors connaître votre adresse IP. Quand vous choisissez de masquer votre adresse IP, vos appels passent par un relais de Meeshy ; si aucun relais n'est disponible, l'appel n'a pas lieu.",
          ],
        },
      ],
    },
    {
      title: 'Services tiers intégrés',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Certaines fonctionnalités affichent un contenu que votre appareil va chercher directement chez un service tiers. Comme tout site que vous consultez, ce service reçoit alors l'adresse IP de votre appareil et la requête faite, et il applique ses propres conditions d'utilisation et sa propre politique de confidentialité.",
            "C'est le cas des GIF et des stickers animés, fournis par KLIPY. Quand vous en cherchez un, quand vous en envoyez un, et quand vous affichez un GIF ou un sticker KLIPY reçu, KLIPY reçoit votre adresse IP, votre recherche et le média demandé, ainsi qu'un identifiant tiré au hasard sur votre appareil, qui ne permet pas de vous identifier. Cela vaut aussi dans une conversation chiffrée de bout en bout : vos messages y restent chiffrés, mais le média est chargé chez KLIPY.",
            "Cette information vaut pour chaque utilisation de ces fonctionnalités : l'application ne la répète pas au moment de l'usage. Notre politique de confidentialité tient la liste à jour des services tiers concernés.",
          ],
        },
      ],
    },
    {
      title: 'Limitation de responsabilité',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            "Meeshy est fourni \"tel quel\" sans garanties d'aucune sorte. Nous ne sommes pas responsables des dommages résultant de l'utilisation ou de l'impossibilité d'utiliser le service.",
          ],
        },
      ],
    },
    {
      title: 'Résiliation',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            'Nous nous réservons le droit de suspendre ou de résilier votre compte à tout moment, avec ou sans préavis, pour violation de ces conditions.',
          ],
        },
      ],
    },
    {
      title: 'Modifications des conditions',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            'Nous pouvons modifier ces conditions à tout moment. Les changements importants seront notifiés par email ou via une notification sur la plateforme.',
          ],
        },
      ],
    },
    {
      title: 'Droit applicable',
      blocks: [
        {
          kind: 'paragraphes',
          body: [
            'Ces conditions sont régies par les lois françaises. Tout litige sera soumis à la juridiction exclusive des tribunaux de Paris.',
          ],
        },
      ],
    },
    {
      title: 'Contact',
      blocks: [
        {
          kind: 'paragraphes',
          body: ["Pour toute question concernant ces conditions d'utilisation, veuillez nous contacter :"],
        },
        {
          kind: 'encadre',
          rows: [
            { text: 'Email : legal@meeshy.me', href: 'mailto:legal@meeshy.me' },
            { text: 'Adresse : 12 Rue de la Paix, 75002 Paris, France' },
          ],
        },
      ],
    },
  ],
  run: {
    title: 'Liens utiles',
    links: [
      { label: 'À propos', href: '/about' },
      { label: 'Contact', href: '/contact' },
      { label: 'Partenaires', href: '/partners' },
      { label: 'Politique de confidentialité', href: '/privacy' },
      { label: 'Sécurité des enfants', href: '/child-safety' },
      { label: 'Mineurs', href: '/minors' },
    ],
  },
};
