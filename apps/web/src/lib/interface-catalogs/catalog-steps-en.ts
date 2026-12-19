/** MES PAS DU JOUR (#18750) — les clés `steps.*`, source française : `catalog-steps-fr.ts`. */
import type { StepsCatalog } from '../i18n-steps-catalog';

const en = {
  'steps.title': 'Share my steps of the day',
  'steps.consent.what': 'What is sent: the number of steps and the distance of the day, rounded (to the hundred steps, to the nearest 100 m). Never a route, never a location, never an hour-by-hour log.',
  'steps.consent.who': 'To whom: all your Blood links, now and in the future. Each one can be excluded from their profile.',
  'steps.consent.duration': 'How long: the day only. Steps are cleared shortly after midnight; nothing is kept beyond that.',
  'steps.consent.server': 'Meeshy sees these numbers in order to deliver them: they are not end-to-end encrypted.',
  'steps.consent.source': 'They are counted by the Meeshy app on your phone, never by this browser. This is not a medical measurement.',
  'steps.consent.withdraw': 'To stop, switch it off here: your steps are cleared for your Blood links at once.',
  'steps.consent.toggle': 'I agree to share my steps of the day',
  'steps.detail.title': 'Steps today',
  'steps.today': '{steps} steps today',
  'steps.todayWithDistance': '{steps} steps · {distance} today',
  'steps.spoken': '{name} walked {steps} steps today',
  'steps.spokenWithDistance': '{name} walked {steps} steps today, {distance}',
  'steps.share.title': 'Share my steps of the day with {name}',
  'steps.share.needsConsent': 'First give your consent in your profile, under “Share my steps of the day”.',
  'steps.problem.minor': 'This sharing is for people aged 15 and over.',
  'steps.problem.stale': 'The consent text has changed: read it again, then turn sharing back on.',
  'steps.problem.busy': 'Try again in a moment.',
  'steps.problem.offline': 'Offline: nothing was saved.',
  'steps.problem.failed': 'This could not be saved.',
} as const satisfies StepsCatalog;

export default en;
