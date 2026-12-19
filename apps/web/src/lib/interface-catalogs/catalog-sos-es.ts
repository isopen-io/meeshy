/**
 * LE SOS (#14148, SEC-01 ; accusé #21115, VIE-02), langue « es » — chargée à la demande (`i18n-sos-catalog.ts`),
 * jamais au démarrage.
 */
import type { SosCatalog } from '../i18n-sos-catalog';

const es = {
  'sos.region': 'SOS en curso',
  'sos.announce.started': '{name} ha enviado un SOS',
  'sos.announce.startedSomeone': 'Un ser cercano ha enviado un SOS',
  'sos.announce.ended': '{name} ha terminado su SOS',
  'sos.announce.endedSomeone': 'Un ser cercano ha terminado su SOS',
  'sos.card.title': 'SOS de {name}',
  'sos.card.titleSomeone': 'SOS de un ser cercano',
  'sos.card.since': 'Desde las {time}',
  'sos.card.discreet': 'SOS discreto: no lo llames en voz alta.',
  'sos.card.escalation': 'Lo recibes porque su círculo de Sangre no respondió.',
  'sos.card.battery': 'Batería: {value}',
  'sos.card.batteryCharging': 'Batería: {value}, cargando',
  'sos.card.map': 'Ver su ubicación',
  'sos.card.counts': 'Visto: {seen} · En camino: {coming}',
  'sos.ack.seen': 'Lo he visto',
  'sos.ack.coming': 'Voy para allá',
  'sos.ack.seenLabel': 'Decir que has visto este SOS',
  'sos.ack.comingLabel': 'Decir que vas en camino',
  'sos.ack.failed': 'No se pudo enviar la confirmación.',
  'sos.ack.offline': 'Sin conexión: la confirmación no se envió.',
} as const satisfies SosCatalog;

export default es;
