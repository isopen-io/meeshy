/** « DISPO POUR UN APPEL » (#18743) — les clés `callAvailability.*`, source française : `catalog-call-availability-fr.ts`. */
import type { CallAvailabilityCatalog } from '../i18n-call-availability-catalog';

const en = {
  'callAvailability.title': 'Free for a call',
  'callAvailability.explain': 'Your Friends see it, and each one can be excluded from their profile. It turns itself off.',
  'callAvailability.hour': '1 hour',
  'callAvailability.hour.label': 'Free for a call for 1 hour',
  'callAvailability.evening': 'Tonight',
  'callAvailability.evening.label': 'Free for a call until midnight',
  'callAvailability.mine': 'Free until {time}',
  'callAvailability.stop': 'No longer free',
  'callAvailability.stopped': 'You are no longer free for a call.',
  'callAvailability.until': 'Free for a call until {time}',
  'callAvailability.announce': '{name} is free for a call',
  'callAvailability.announceSomeone': 'A Friend is free for a call',
  'callAvailability.share.title': 'Show them when I’m free for a call',
  'callAvailability.share.explain': 'When off, {name} no longer sees when you are free for a call.',
  'callAvailability.problem.busy': 'Try again in a moment.',
  'callAvailability.problem.offline': 'Offline: nothing was saved.',
  'callAvailability.problem.failed': 'This could not be saved.',
} as const satisfies CallAvailabilityCatalog;

export default en;
