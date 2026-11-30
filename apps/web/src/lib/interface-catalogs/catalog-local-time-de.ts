/** L'HEURE LOCALE D'UN AMI (#18739) — les clés `localTime.*`, source française : `catalog-local-time-fr.ts`. */
import type { LocalTimeCatalog } from '../i18n-local-time-catalog';

const de = {
  'localTime.headline': 'Bei {name} ist es {time}',
  'localTime.detail.title': 'Ortszeit',
  'localTime.detail.value': '{time} ({offset})',
  'localTime.announce.changed': '{name} lebt jetzt nach der Zeit von {city}',
  'localTime.announce.changedSomeone': 'Ein Freund lebt jetzt nach der Zeit von {city}',
  'localTime.global.short': 'Meine Ortszeit mit meinen Freunden teilen',
  'localTime.settings.failed': 'Die Einstellung konnte nicht gespeichert werden.',
  'localTime.settings.offline': 'Offline: Die Einstellung wurde nicht gespeichert.',
} as const satisfies LocalTimeCatalog;

export default de;
