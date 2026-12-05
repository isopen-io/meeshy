/**
 * LE SOS (#14148, SEC-01 ; accusé #21115, VIE-02) — la source des clés `sos.*` : les annonces de la pastille de
 * synchronisation (« a lancé un SOS », « a terminé son SOS »), la carte d'un SOS en cours (discret, escalade,
 * batterie, position, comptes d'accusés) et ses deux accusés. Chargée à la demande (`lib/i18n-sos-catalog.ts`).
 */
const fr = {
  'sos.region': 'SOS en cours',
  'sos.announce.started': '{name} a lancé un SOS',
  'sos.announce.startedSomeone': 'Un proche a lancé un SOS',
  'sos.announce.ended': '{name} a terminé son SOS',
  'sos.announce.endedSomeone': 'Un proche a terminé son SOS',
  'sos.card.title': 'SOS de {name}',
  'sos.card.titleSomeone': 'SOS d’un proche',
  'sos.card.since': 'Depuis {time}',
  'sos.card.discreet': 'SOS discret : ne l’appelez pas à voix haute.',
  'sos.card.escalation': 'Vous le recevez car ses Sangs n’ont pas répondu.',
  'sos.card.battery': 'Batterie : {value}',
  'sos.card.batteryCharging': 'Batterie : {value}, en charge',
  'sos.card.map': 'Voir sa position',
  'sos.card.counts': 'Vu : {seen} · En route : {coming}',
  'sos.ack.seen': 'Je l’ai vu',
  'sos.ack.coming': 'J’arrive',
  'sos.ack.seenLabel': 'Dire que vous avez vu ce SOS',
  'sos.ack.comingLabel': 'Dire que vous arrivez',
  'sos.ack.failed': 'L’accusé n’a pas pu être envoyé.',
  'sos.ack.offline': 'Hors ligne : l’accusé n’a pas été envoyé.',
} as const;

export default fr;
