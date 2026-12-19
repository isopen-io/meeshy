/**
 * « DISPO POUR UN APPEL » (#18743, TEL-07) — la source des clés `callAvailability.*` : la section de « Moi » (« 1 heure »,
 * « Ce soir », « Dispo jusqu'à 18:30 », « Plus dispo »), la ligne « Dispo pour un appel jusqu'à 18:30 » de l'en-tête
 * d'un direct, de la fiche et du profil, l'annonce de la pastille, le réglage par personne et les refus. `{time}` arrive
 * au format de la locale (`Intl.DateTimeFormat`). Aucune formulation genrée. Chargée à la demande
 * (`lib/i18n-call-availability-catalog.ts`).
 */
const fr = {
  'callAvailability.title': 'Dispo pour un appel',
  'callAvailability.explain': 'Vos Amis le voient, et chacun peut être exclu depuis sa fiche. Ça s’éteint tout seul.',
  'callAvailability.hour': '1 heure',
  'callAvailability.hour.label': 'Dispo pour un appel pendant 1 heure',
  'callAvailability.evening': 'Ce soir',
  'callAvailability.evening.label': 'Dispo pour un appel jusqu’à minuit',
  'callAvailability.mine': 'Dispo jusqu’à {time}',
  'callAvailability.stop': 'Plus dispo',
  'callAvailability.stopped': 'Vous n’êtes plus dispo pour un appel.',
  'callAvailability.until': 'Dispo pour un appel jusqu’à {time}',
  'callAvailability.announce': '{name} est dispo pour un appel',
  'callAvailability.announceSomeone': 'Un Ami est dispo pour un appel',
  'callAvailability.share.title': 'Lui montrer quand je suis dispo pour un appel',
  'callAvailability.share.explain': 'Coupé, {name} ne voit plus quand vous êtes dispo pour un appel.',
  'callAvailability.problem.busy': 'Réessayez dans un instant.',
  'callAvailability.problem.offline': 'Hors ligne : rien n’a été enregistré.',
  'callAvailability.problem.failed': 'Ça n’a pas pu être enregistré.',
} as const;

export default fr;
