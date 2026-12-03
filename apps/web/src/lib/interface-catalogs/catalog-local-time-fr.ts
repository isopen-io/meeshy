/**
 * L'HEURE LOCALE D'UN AMI (#18739, TEL-03) — la source des clés `localTime.*` : la ligne de l'en-tête d'un direct
 * (« Il est 3:10 chez Awa »), la ligne de la fiche et du profil (« Heure locale · 3:10 (UTC+9) »), l'annonce de la
 * pastille quand l'Ami change de fuseau, et le réglage « Partager mon heure locale avec mes Amis ». Chargée à la
 * demande (`lib/i18n-local-time-catalog.ts`).
 */
const fr = {
  'localTime.headline': 'Il est {time} chez {name}',
  'localTime.detail.title': 'Heure locale',
  'localTime.detail.value': '{time} ({offset})',
  'localTime.announce.changed': '{name} est maintenant à l’heure de {city}',
  'localTime.announce.changedSomeone': 'Un Ami est maintenant à l’heure de {city}',
  'localTime.global.short': 'Partager mon heure locale avec mes Amis',
  'localTime.settings.failed': 'Le réglage n’a pas pu être enregistré.',
  'localTime.settings.offline': 'Hors ligne : le réglage n’a pas été enregistré.',
} as const;

export default fr;
