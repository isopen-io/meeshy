/** « DISPO POUR UN APPEL » (#18743) — les clés `callAvailability.*`, source française : `catalog-call-availability-fr.ts`. */
import type { CallAvailabilityCatalog } from '../i18n-call-availability-catalog';

const it = {
  'callAvailability.title': 'Disponibile per una chiamata',
  'callAvailability.explain': 'I tuoi Amici lo vedono, e ognuno può essere escluso dalla sua scheda. Si spegne da solo.',
  'callAvailability.hour': '1 ora',
  'callAvailability.hour.label': 'Disponibile per una chiamata per 1 ora',
  'callAvailability.evening': 'Stasera',
  'callAvailability.evening.label': 'Disponibile per una chiamata fino a mezzanotte',
  'callAvailability.mine': 'Disponibile fino alle {time}',
  'callAvailability.stop': 'Non più disponibile',
  'callAvailability.stopped': 'Non sei più disponibile per una chiamata.',
  'callAvailability.until': 'Disponibile per una chiamata fino alle {time}',
  'callAvailability.announce': '{name} è disponibile per una chiamata',
  'callAvailability.announceSomeone': 'Un Amico è disponibile per una chiamata',
  'callAvailability.share.title': 'Mostrare quando sono disponibile per una chiamata',
  'callAvailability.share.explain': 'Se disattivato, {name} non vede più quando sei disponibile per una chiamata.',
  'callAvailability.problem.busy': 'Riprova tra un momento.',
  'callAvailability.problem.offline': 'Offline: non è stato salvato nulla.',
  'callAvailability.problem.failed': 'Non è stato possibile salvare.',
} as const satisfies CallAvailabilityCatalog;

export default it;
