/** L'HEURE LOCALE D'UN AMI (#18739) — les clés `localTime.*`, source française : `catalog-local-time-fr.ts`. */
import type { LocalTimeCatalog } from '../i18n-local-time-catalog';

const it = {
  'localTime.headline': 'Da {name} sono le {time}',
  'localTime.detail.title': 'Ora locale',
  'localTime.detail.value': '{time} ({offset})',
  'localTime.announce.changed': '{name} ora segue l’ora di {city}',
  'localTime.announce.changedSomeone': 'Un Amico ora segue l’ora di {city}',
  'localTime.global.short': 'Condividi la mia ora locale con i miei Amici',
  'localTime.settings.failed': 'Non è stato possibile salvare l’impostazione.',
  'localTime.settings.offline': 'Offline: l’impostazione non è stata salvata.',
} as const satisfies LocalTimeCatalog;

export default it;
