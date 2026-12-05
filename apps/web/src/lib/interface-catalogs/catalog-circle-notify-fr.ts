/**
 * « QUI EST PRÉVENU » (#14063), FRANÇAIS — la SOURCE des clés `circleNotify.*` : la section de Réglages ›
 * Notifications. Il porte aussi les libellés propres aux volets Notifications et Confidentialité (#21807) —
 * Push, E-mail et les titres de section d'iOS, Général et Visibilité —, chargés avec eux. Hors du catalogue d'interface, arrivé à son plafond : chargé
 * par la section (`i18n-circle-notify-catalog.ts`), jamais au démarrage.
 */
const fr = {
  'circleNotify.title': 'Qui est prévenu',
  'circleNotify.intro': 'Choisissez, action par action, le cercle de votre entourage qui reçoit une notification.',
  'circleNotify.family.publication': 'Mes publications',
  'circleNotify.family.onMyContent': 'L’activité des autres sur mes contenus',
  'circleNotify.family.elsewhere': 'Mon activité ailleurs',
  'circleNotify.summary.mixed': 'Selon l’action',
  'circleNotify.action.post': 'Publication',
  'circleNotify.action.reel': 'Réel',
  'circleNotify.action.story': 'Story',
  'circleNotify.action.mood': 'Humeur',
  'circleNotify.action.repost': 'Republication',
  'circleNotify.action.share': 'Partage',
  'circleNotify.action.comment': 'Commentaire',
  'circleNotify.action.reaction': 'Réaction',
  'circleNotify.action.quote': 'Citation',
  'circleNotify.action.reference': 'Référence',
  'circleNotify.action.mention': 'Mention',
  'circleNotify.choice.NOBODY': 'Personne',
  'circleNotify.explain.NOBODY': 'Personne de votre entourage n’est prévenu.',
  'circleNotify.explain.COMMUNITY': 'Tous vos liens, de Sang à Connaissance, et les membres des communautés que vous partagez.',
  'circleNotify.explain.PUBLIC': 'Les mêmes personnes que Communauté : Meeshy n’a pas d’abonnés, aucun inconnu n’est prévenu.',
  'circleNotify.loading': 'Chargement…',
  'circleNotify.unavailable': 'Impossible de lire ces réglages.',
  'circleNotify.retry': 'Réessayer',
  'settings.notif.push': 'Notifications push',
  'settings.notif.email': 'E-mail',
  'settings.notif.general': 'Général',
  'settings.privacy.visibility': 'Visibilité',
  'settings.privacy.calls': 'Appels',
  'settings.privacy.encryption': 'Chiffrement',
  'settings.privacy.e2ee_devices': 'Mes appareils chiffrés',
  'settings.notif.messages': 'Messages',
  'settings.notif.contacts_groups': 'Contacts et groupes',
} as const;

export default fr;
