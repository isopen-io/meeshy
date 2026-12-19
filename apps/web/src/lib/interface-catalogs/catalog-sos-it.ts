/**
 * LE SOS (#14148, SEC-01 ; accusé #21115, VIE-02), langue « it » — chargée à la demande (`i18n-sos-catalog.ts`),
 * jamais au démarrage.
 */
import type { SosCatalog } from '../i18n-sos-catalog';

const it = {
  'sos.region': 'SOS in corso',
  'sos.announce.started': '{name} ha inviato un SOS',
  'sos.announce.startedSomeone': 'Una persona cara ha inviato un SOS',
  'sos.announce.ended': '{name} ha terminato il suo SOS',
  'sos.announce.endedSomeone': 'Una persona cara ha terminato il suo SOS',
  'sos.card.title': 'SOS di {name}',
  'sos.card.titleSomeone': 'SOS di una persona cara',
  'sos.card.since': 'Dalle {time}',
  'sos.card.discreet': 'SOS discreto: non chiamarla ad alta voce.',
  'sos.card.escalation': 'Lo ricevi perché la sua cerchia di Sangue non ha risposto.',
  'sos.card.battery': 'Batteria: {value}',
  'sos.card.batteryCharging': 'Batteria: {value}, in carica',
  'sos.card.map': 'Vedi la posizione',
  'sos.card.counts': 'Visto: {seen} · In arrivo: {coming}',
  'sos.ack.seen': 'L’ho visto',
  'sos.ack.coming': 'Arrivo',
  'sos.ack.seenLabel': 'Di’ che hai visto questo SOS',
  'sos.ack.comingLabel': 'Di’ che stai arrivando',
  'sos.ack.failed': 'Impossibile inviare la conferma.',
  'sos.ack.offline': 'Offline: la conferma non è stata inviata.',
} as const satisfies SosCatalog;

export default it;
