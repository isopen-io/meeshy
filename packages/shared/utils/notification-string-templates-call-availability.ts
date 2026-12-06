/**
 * Les gabarits de « DISPO POUR UN APPEL » (#18743, TEL-07), langue par langue — à part pour que
 * `notification-string-templates.ts` tienne dans son budget de taille (#4532).
 *
 * La pose : « Awa est dispo pour un appel », puis « Jusqu'à 18:30 » (l'heure formatée dans la langue et le
 * fuseau du destinataire) ou, sans fuseau connu, une invitation sans heure. La fin manuelle remplace la
 * bannière livrée, sous le même fil.
 */

import type { NotificationLanguage, NotificationStringKey } from './notification-strings.js';

type CallAvailabilityKey = Extract<NotificationStringKey, `callAvailability.${string}`>;

export const CALL_AVAILABILITY_TEMPLATES: Record<NotificationLanguage, Record<CallAvailabilityKey, string>> = {
  fr: {
    'callAvailability.availableTitle': '{actor} est dispo pour un appel',
    'callAvailability.untilBody': 'Jusqu’à {end}',
    'callAvailability.nowBody': 'C’est le bon moment pour appeler',
    'callAvailability.endedTitle': '{actor} n’est plus dispo pour un appel',
    'callAvailability.endedBody': 'Ce sera pour une autre fois',
  },
  en: {
    'callAvailability.availableTitle': '{actor} is free for a call',
    'callAvailability.untilBody': 'Until {end}',
    'callAvailability.nowBody': 'A good moment to call',
    'callAvailability.endedTitle': '{actor} is no longer free for a call',
    'callAvailability.endedBody': 'Maybe another time',
  },
  es: {
    'callAvailability.availableTitle': '{actor} está disponible para una llamada',
    'callAvailability.untilBody': 'Hasta las {end}',
    'callAvailability.nowBody': 'Buen momento para llamar',
    'callAvailability.endedTitle': '{actor} ya no está disponible para una llamada',
    'callAvailability.endedBody': 'Será en otra ocasión',
  },
  pt: {
    'callAvailability.availableTitle': '{actor} está disponível para uma chamada',
    'callAvailability.untilBody': 'Até {end}',
    'callAvailability.nowBody': 'Bom momento para ligar',
    'callAvailability.endedTitle': '{actor} não está mais disponível para uma chamada',
    'callAvailability.endedBody': 'Fica para outra vez',
  },
  de: {
    'callAvailability.availableTitle': '{actor} hat Zeit für einen Anruf',
    'callAvailability.untilBody': 'Bis {end}',
    'callAvailability.nowBody': 'Ein guter Moment zum Anrufen',
    'callAvailability.endedTitle': '{actor} hat keine Zeit mehr für einen Anruf',
    'callAvailability.endedBody': 'Vielleicht ein andermal',
  },
  it: {
    'callAvailability.availableTitle': '{actor} è disponibile per una chiamata',
    'callAvailability.untilBody': 'Fino alle {end}',
    'callAvailability.nowBody': 'Un buon momento per chiamare',
    'callAvailability.endedTitle': '{actor} non è più disponibile per una chiamata',
    'callAvailability.endedBody': 'Sarà per un’altra volta',
  },
  ar: {
    'callAvailability.availableTitle': '{actor} متاح لمكالمة',
    'callAvailability.untilBody': 'حتى {end}',
    'callAvailability.nowBody': 'وقت مناسب للاتصال',
    'callAvailability.endedTitle': '{actor} لم يعد متاحًا لمكالمة',
    'callAvailability.endedBody': 'ربما في وقت آخر',
  },
  'zh-Hans': {
    'callAvailability.availableTitle': '{actor} 现在可以通话',
    'callAvailability.untilBody': '直到 {end}',
    'callAvailability.nowBody': '正是打电话的好时机',
    'callAvailability.endedTitle': '{actor} 现在不方便通话了',
    'callAvailability.endedBody': '下次再聊',
  },
};
