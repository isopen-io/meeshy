/** « JE NE ME SENS PAS BIEN » (#18749) — les clés `unwell.*`, source française : `catalog-unwell-fr.ts`. */
import type { UnwellCatalog } from '../i18n-unwell-catalog';

const en = {
  'unwell.title': 'Tell my Blood links if I don’t feel well',
  'unwell.consent.what': 'What is sent: a “needs you” alert, then, in Meeshy, “not feeling well since 2:10 PM”. Never free text, never a measurement.',
  'unwell.consent.who': 'To whom: all your Blood links, now and in the future. Each one can be excluded from their profile.',
  'unwell.consent.duration': 'How long: 12 hours at most, or until “I feel better”. Nothing is kept afterwards.',
  'unwell.consent.server': 'Meeshy sees this signal in order to deliver it: it is not end-to-end encrypted.',
  'unwell.consent.emergency': 'In an emergency, call 112.',
  'unwell.consent.withdraw': 'To stop, switch it off here: the state is cleared for your Blood links at once.',
  'unwell.consent.toggle': 'I agree to tell my Blood links',
  'unwell.declare': 'I don’t feel well',
  'unwell.declare.needsConsent': 'First turn on the consent above.',
  'unwell.better': 'I feel better',
  'unwell.sent': 'Your Blood links have been told since {time}',
  'unwell.sentCount': 'Blood links told: {count}',
  'unwell.betterSent': 'Got it: the alert is lifted.',
  'unwell.detail.title': 'Not feeling well',
  'unwell.detail.since': 'Not feeling well since {time}',
  'unwell.announce.declared': '{name} isn’t feeling well',
  'unwell.announce.declaredSomeone': 'A Blood link isn’t feeling well',
  'unwell.share.title': 'Tell them if I don’t feel well',
  'unwell.share.explain': '{name} gets an alert when you say “I don’t feel well”.',
  'unwell.share.needsConsent': 'First give your consent in your profile, under “Tell my Blood links if I don’t feel well”.',
  'unwell.problem.minor': 'This alert is for people aged 15 and over. To ask for help, write to someone close in a conversation.',
  'unwell.problem.stale': 'The consent text has changed: read it again, then turn the alert back on.',
  'unwell.problem.consentRequired': 'Your consent is needed: turn it on above.',
  'unwell.problem.busy': 'Try again in a moment.',
  'unwell.problem.offline': 'Offline: nothing was sent.',
  'unwell.problem.failed': 'This could not be saved.',
} as const satisfies UnwellCatalog;

export default en;
