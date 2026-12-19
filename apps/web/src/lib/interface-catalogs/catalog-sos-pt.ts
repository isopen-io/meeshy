/**
 * LE SOS (#14148, SEC-01 ; accusé #21115, VIE-02), langue « pt » — chargée à la demande (`i18n-sos-catalog.ts`),
 * jamais au démarrage.
 */
import type { SosCatalog } from '../i18n-sos-catalog';

const pt = {
  'sos.region': 'SOS em curso',
  'sos.announce.started': '{name} enviou um SOS',
  'sos.announce.startedSomeone': 'Uma pessoa próxima enviou um SOS',
  'sos.announce.ended': '{name} encerrou o SOS',
  'sos.announce.endedSomeone': 'Uma pessoa próxima encerrou o SOS',
  'sos.card.title': 'SOS de {name}',
  'sos.card.titleSomeone': 'SOS de uma pessoa próxima',
  'sos.card.since': 'Desde as {time}',
  'sos.card.discreet': 'SOS discreto: não a chame em voz alta.',
  'sos.card.escalation': 'Você o recebe porque o círculo de Sangue não respondeu.',
  'sos.card.battery': 'Bateria: {value}',
  'sos.card.batteryCharging': 'Bateria: {value}, carregando',
  'sos.card.map': 'Ver a localização',
  'sos.card.counts': 'Visto: {seen} · A caminho: {coming}',
  'sos.ack.seen': 'Eu vi',
  'sos.ack.coming': 'Estou indo',
  'sos.ack.seenLabel': 'Dizer que viu este SOS',
  'sos.ack.comingLabel': 'Dizer que está a caminho',
  'sos.ack.failed': 'Não foi possível enviar a confirmação.',
  'sos.ack.offline': 'Offline: a confirmação não foi enviada.',
} as const satisfies SosCatalog;

export default pt;
