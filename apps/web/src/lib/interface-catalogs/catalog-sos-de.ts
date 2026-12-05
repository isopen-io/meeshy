/**
 * LE SOS (#14148, SEC-01 ; accusé #21115, VIE-02), langue « de » — chargée à la demande (`i18n-sos-catalog.ts`),
 * jamais au démarrage.
 */
import type { SosCatalog } from '../i18n-sos-catalog';

const de = {
  'sos.region': 'SOS läuft',
  'sos.announce.started': '{name} hat ein SOS gesendet',
  'sos.announce.startedSomeone': 'Eine nahestehende Person hat ein SOS gesendet',
  'sos.announce.ended': '{name} hat das SOS beendet',
  'sos.announce.endedSomeone': 'Eine nahestehende Person hat das SOS beendet',
  'sos.card.title': 'SOS von {name}',
  'sos.card.titleSomeone': 'SOS einer nahestehenden Person',
  'sos.card.since': 'Seit {time}',
  'sos.card.discreet': 'Stilles SOS: nicht laut anrufen oder rufen.',
  'sos.card.escalation': 'Sie erhalten es, weil der Blutkreis nicht geantwortet hat.',
  'sos.card.battery': 'Akku: {value}',
  'sos.card.batteryCharging': 'Akku: {value}, lädt',
  'sos.card.map': 'Standort ansehen',
  'sos.card.counts': 'Gesehen: {seen} · Unterwegs: {coming}',
  'sos.ack.seen': 'Gesehen',
  'sos.ack.coming': 'Ich komme',
  'sos.ack.seenLabel': 'Mitteilen, dass Sie dieses SOS gesehen haben',
  'sos.ack.comingLabel': 'Mitteilen, dass Sie unterwegs sind',
  'sos.ack.failed': 'Die Bestätigung konnte nicht gesendet werden.',
  'sos.ack.offline': 'Offline: Die Bestätigung wurde nicht gesendet.',
} as const satisfies SosCatalog;

export default de;
