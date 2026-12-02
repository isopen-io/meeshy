/**
 * LE SOMMEIL DÉDUIT (#18740, TEL-04) — la source des clés `sleep.*` : « Dort depuis 23:40 » / « Réveillé·e depuis
 * 07:05 » de l'en-tête d'un direct, de la fiche et du profil, l'annonce NEUTRE du réveil sur la pastille
 * (« Awa : réveil à 07:05 », jamais genrée), l'accord global « Partager mon sommeil » de « Moi » et ce qu'il dit
 * (quoi, à qui, comment le retirer), l'accord par personne et la correction à la main. Chargée à la demande
 * (`lib/i18n-sleep-catalog.ts`).
 */
const fr = {
  'sleep.detail.title': 'Sommeil',
  'sleep.detail.asleep': 'Dort depuis {time}',
  'sleep.detail.awake': 'Réveillé·e depuis {time}',
  'sleep.announce.woke': '{name} : réveil à {time}',
  'sleep.announce.wokeSomeone': 'Une personne proche : réveil à {time}',
  'sleep.share.title': 'Partager mon sommeil',
  'sleep.share.explain': '{name} voit si vous dormez ou êtes réveillé·e, et depuis quand.',
  'sleep.share.needsConsent': 'Donnez d’abord votre accord dans votre profil, sous « Partager mon sommeil ».',
  'sleep.global.title': 'Partager mon sommeil',
  'sleep.global.what': 'Ce qui est partagé : si vous dormez ou êtes réveillé·e, et depuis quand, déduit de la charge de nuit de votre téléphone.',
  'sleep.global.who': 'À qui : seulement les Proches et les Sangs à qui vous l’ouvrez, un par un.',
  'sleep.global.withdraw': 'Pour le retirer, coupez ici : c’est immédiat.',
  'sleep.global.question': 'D’où vient ce que je partage ?',
  'sleep.global.webNote': 'Votre téléphone le déduit seul. Ce navigateur ne lit ni sa charge ni son activité : ici, vous pouvez seulement corriger.',
  'sleep.global.minor': 'Ce partage est réservé aux 15 ans et plus.',
  'sleep.global.stale': 'Le texte de l’accord a changé : relisez-le, puis réessayez.',
  'sleep.manual.title': 'Corriger maintenant',
  'sleep.manual.asleep': 'Je dors',
  'sleep.manual.awake': 'Je suis réveillé·e',
  'sleep.manual.sent': 'C’est noté.',
  'sleep.settings.failed': 'Le réglage n’a pas pu être enregistré.',
  'sleep.settings.offline': 'Hors ligne : le réglage n’a pas été enregistré.',
  'sleep.settings.busy': 'Réessayez dans un instant.',
} as const;

export default fr;
