/** « DISPO POUR UN APPEL » (#18743) — les clés `callAvailability.*`, source française : `catalog-call-availability-fr.ts`. */
import type { CallAvailabilityCatalog } from '../i18n-call-availability-catalog';

const de = {
  'callAvailability.title': 'Bereit für einen Anruf',
  'callAvailability.explain': 'Deine Freunde sehen es, und jede Person lässt sich in ihrem Profil ausschließen. Es schaltet sich von selbst ab.',
  'callAvailability.hour': '1 Stunde',
  'callAvailability.hour.label': 'Eine Stunde lang bereit für einen Anruf',
  'callAvailability.evening': 'Heute Abend',
  'callAvailability.evening.label': 'Bis Mitternacht bereit für einen Anruf',
  'callAvailability.mine': 'Bereit bis {time}',
  'callAvailability.stop': 'Nicht mehr bereit',
  'callAvailability.stopped': 'Du bist nicht mehr bereit für einen Anruf.',
  'callAvailability.until': 'Bereit für einen Anruf bis {time}',
  'callAvailability.announce': '{name} ist bereit für einen Anruf',
  'callAvailability.announceSomeone': 'Eine befreundete Person ist bereit für einen Anruf',
  'callAvailability.share.title': 'Zeigen, wann ich für einen Anruf bereit bin',
  'callAvailability.share.explain': 'Ausgeschaltet sieht {name} nicht mehr, wann du für einen Anruf bereit bist.',
  'callAvailability.problem.busy': 'Versuch es gleich noch einmal.',
  'callAvailability.problem.offline': 'Offline: Nichts wurde gespeichert.',
  'callAvailability.problem.failed': 'Das konnte nicht gespeichert werden.',
} as const satisfies CallAvailabilityCatalog;

export default de;
