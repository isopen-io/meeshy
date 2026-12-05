/**
 * LE SOS (#14148, SEC-01 ; accusé #21115, VIE-02), langue « ar » — chargée à la demande (`i18n-sos-catalog.ts`),
 * jamais au démarrage.
 */
import type { SosCatalog } from '../i18n-sos-catalog';

const ar = {
  'sos.region': 'نداء استغاثة جارٍ',
  'sos.announce.started': 'أرسل {name} نداء استغاثة',
  'sos.announce.startedSomeone': 'أرسل أحد المقرّبين نداء استغاثة',
  'sos.announce.ended': 'أنهى {name} نداء الاستغاثة',
  'sos.announce.endedSomeone': 'أنهى أحد المقرّبين نداء الاستغاثة',
  'sos.card.title': 'نداء استغاثة من {name}',
  'sos.card.titleSomeone': 'نداء استغاثة من أحد المقرّبين',
  'sos.card.since': 'منذ {time}',
  'sos.card.discreet': 'نداء استغاثة سرّي: لا تناده بصوت عالٍ.',
  'sos.card.escalation': 'وصلك لأن دائرة الدم لديه لم تستجب.',
  'sos.card.battery': 'البطارية: {value}',
  'sos.card.batteryCharging': 'البطارية: {value}، قيد الشحن',
  'sos.card.map': 'عرض موقعه',
  'sos.card.counts': 'شوهد: {seen} · في الطريق: {coming}',
  'sos.ack.seen': 'رأيته',
  'sos.ack.coming': 'أنا قادم',
  'sos.ack.seenLabel': 'أخبره بأنك رأيت نداء الاستغاثة',
  'sos.ack.comingLabel': 'أخبره بأنك في الطريق',
  'sos.ack.failed': 'تعذّر إرسال التأكيد.',
  'sos.ack.offline': 'غير متصل: لم يُرسل التأكيد.',
} as const satisfies SosCatalog;

export default ar;
