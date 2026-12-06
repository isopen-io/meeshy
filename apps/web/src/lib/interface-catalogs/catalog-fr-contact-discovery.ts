/**
 * CE QUE MES CONTACTS SAVENT DE MOI, ET CE QUE J'APPRENDS D'EUX (#8105, #8285)
 * — tranche du catalogue, extraite pour tenir le budget de taille (motif
 * `catalog-fr-quote.ts`) : chaque langue RÉPAND la sienne dans son catalogue.
 * La discrétion de la recherche par identifiant, l'annonce de mon retour sur
 * Meeshy (réglage de l'ÉMETTEUR) et sa réception (préférence du DESTINATAIRE),
 * et ce qu'un proche peut déclencher chez moi : « Recevoir des Bring » (#16588).
 */
const frContactDiscovery = {
  'settings.privacy.hide_from_search': 'Masquer mon numéro et mon e-mail',
  'settings.privacy.hide_from_search.info':
    'Vos contacts ne vous retrouveront pas par votre numéro ou votre e-mail, et ne seront pas prévenus de votre arrivée.',
  'settings.privacy.notify_contacts_on_return': 'Annoncer mon retour',
  'settings.privacy.notify_contacts_on_return.info':
    'Vos amis et ceux qui ont votre numéro ou votre e-mail voient « était sur Meeshy récemment », au plus toutes les 3 heures.',
  'settings.privacy.attach_city': 'Joindre ma ville à mes publications',
  'settings.privacy.attach_city.info': 'Seule la ville part avec vos publications, jamais votre position précise.',
  'settings.privacy.attach_city.question': 'Qu’est-ce qui part avec mes publications ?',
  'settings.notif.contact_activity': 'Retour d’un contact',
  'settings.notif.contact_activity.info': 'Une notification quand un contact revient sur Meeshy.',
  'settings.notif.blood_proximity': 'Un de mes Sangs tout près',
  'settings.notif.blood_proximity.info': 'Une notification quand un de vos Sangs s’approche, pour vous voir tous les deux sur la carte.',
  'settings.notif.bring': 'Recevoir des Bring',
  'settings.notif.bring.info':
    'Un Proche peut faire sonner votre téléphone pour une urgence extrême, même en silencieux.',
  'settings.notif.together': 'Recevoir les invitations « ensemble »',
  'settings.notif.together.info':
    'Un Proche peut vous inviter à regarder ou écouter ensemble.',
  'settings.notif.talkie': 'Recevoir le talkie',
  'settings.notif.talkie.info':
    'Un Proche peut vous parler en direct, sans que vous décrochiez.',
} as const;

export type ContactDiscoveryCatalogSlice = Readonly<Record<keyof typeof frContactDiscovery, string>>;

export default frContactDiscovery;
