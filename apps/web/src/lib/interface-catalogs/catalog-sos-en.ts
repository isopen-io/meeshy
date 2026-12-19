/**
 * LE SOS (#14148, SEC-01 ; accusé #21115, VIE-02), langue « en » — chargée à la demande (`i18n-sos-catalog.ts`),
 * jamais au démarrage.
 */
import type { SosCatalog } from '../i18n-sos-catalog';

const en = {
  'sos.region': 'SOS in progress',
  'sos.announce.started': '{name} sent an SOS',
  'sos.announce.startedSomeone': 'Someone close sent an SOS',
  'sos.announce.ended': '{name} ended their SOS',
  'sos.announce.endedSomeone': 'Someone close ended their SOS',
  'sos.card.title': 'SOS from {name}',
  'sos.card.titleSomeone': 'SOS from someone close',
  'sos.card.since': 'Since {time}',
  'sos.card.discreet': 'Discreet SOS: do not call out to them.',
  'sos.card.escalation': 'You are receiving it because their Blood circle did not respond.',
  'sos.card.battery': 'Battery: {value}',
  'sos.card.batteryCharging': 'Battery: {value}, charging',
  'sos.card.map': 'See their location',
  'sos.card.counts': 'Seen: {seen} · On the way: {coming}',
  'sos.ack.seen': 'I saw it',
  'sos.ack.coming': 'I’m coming',
  'sos.ack.seenLabel': 'Say you have seen this SOS',
  'sos.ack.comingLabel': 'Say you are on your way',
  'sos.ack.failed': 'The acknowledgement could not be sent.',
  'sos.ack.offline': 'Offline: the acknowledgement was not sent.',
} as const satisfies SosCatalog;

export default en;
