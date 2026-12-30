import type { PhoneRecoveryCatalog } from '@/lib/i18n-phone-recovery-catalog';

/** Récupérer son compte par téléphone, reprendre son numéro — voir `catalog-phone-recovery-fr.ts`. */
const en = {
  'phoneRecovery.lead': 'Get a code by SMS.',
  'phoneRecovery.find': 'Find my account',
  'phoneRecovery.found': 'Account found. Type its full username and email address to get the code.',
  'phoneRecovery.found.username': 'Username',
  'phoneRecovery.found.email': 'Email address',
  'phoneRecovery.found.submit': 'Get the code',
  'phoneRecovery.sent': 'Code sent by SMS to {phone}.',
  'phoneRecovery.code': 'Code received by SMS',
  'phoneRecovery.verify': 'Verify',
  'phoneRecovery.resend': 'Resend the code',
  'phoneRecovery.resent': 'Code sent again.',
  'phoneRecovery.restart': 'Change number',
  'phoneRecovery.working': 'One moment…',
  'phoneRecovery.error.notFound': 'No account can be recovered with this number.',
  'phoneRecovery.error.mismatch': 'These details don’t match this account.',
  'phoneRecovery.error.exhausted': 'Too many attempts. Start again with your number.',
  'phoneRecovery.error.code': 'Incorrect or expired code.',
  'phoneRecovery.error.expired': 'The request has expired. Start again.',
  'phoneRecovery.error.rateLimited': 'Too many attempts. Try again later.',
  'phoneRecovery.error.offline': 'No connection. Check your network and try again.',
  'phoneRecovery.error.failed': 'That didn’t work. Try again.',
  'phoneRecovery.transfer.title': 'This number belongs to another account',
  'phoneRecovery.transfer.body': 'If it’s yours, prove it by SMS: it will move to your new account and leave this one.',
  'phoneRecovery.transfer.action': 'Take this number back',
  'phoneRecovery.transfer.signIn': 'It’s my account: sign in',
  'phoneRecovery.transfer.otherNumber': 'Enter another number',
  'phoneRecovery.transfer.claim': 'A number you take back can’t go with an address already in use. Enter another address.',
} as const satisfies PhoneRecoveryCatalog;

export default en;
