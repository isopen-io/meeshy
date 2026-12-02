/** L'HEURE LOCALE D'UN AMI (#18739) — les clés `localTime.*`, source française : `catalog-local-time-fr.ts`. */
import type { LocalTimeCatalog } from '../i18n-local-time-catalog';

const en = {
  'localTime.headline': 'It’s {time} for {name}',
  'localTime.detail.title': 'Local time',
  'localTime.detail.value': '{time} ({offset})',
  'localTime.announce.changed': '{name} is now on {city} time',
  'localTime.announce.changedSomeone': 'A Friend is now on {city} time',
  'localTime.global.short': 'Share my local time with my Friends',
  'localTime.settings.failed': 'The setting couldn’t be saved.',
  'localTime.settings.offline': 'Offline: the setting wasn’t saved.',
} as const satisfies LocalTimeCatalog;

export default en;
