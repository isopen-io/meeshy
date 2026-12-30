import type { IdentityCatalog } from '@/lib/i18n-identity-catalog';

/** Changer de pseudo, d’adresse ou de numéro — voir `catalog-identity-fr.ts`. */
const en = {
  'identity.username.title': 'Change username',
  'identity.username.new': 'New username',
  'identity.username.rule': '{min} to {max} characters: unaccented letters, digits, - and _. One change every 30 days.',
  'identity.email.title': 'Change email address',
  'identity.email.new': 'New email address',
  'identity.phone.title': 'Change phone number',
  'identity.phone.new': 'New number',
  'identity.phone.hint': 'With the country code, for example +44.',
  'identity.password': 'Current password',
  'identity.password.forgot': 'Forgot password?',
  'identity.send.email': 'Send the link',
  'identity.send.phone': 'Send the code',
  'identity.code': 'Code received by SMS',
  'identity.verify': 'Verify',
  'identity.resend': 'Resend',
  'identity.resent': 'Sent again.',
  'identity.edit': 'Edit',
  'identity.sent.email': 'Open the link sent to {value}. Until then, your current address stays in place.',
  'identity.sent.phone': 'Code sent to {value}. Until then, your current number stays in place.',
  'identity.error.wrongPassword': 'Incorrect password.',
  'identity.error.unchanged': 'It’s already yours.',
  'identity.error.taken': 'Not available. Choose another one.',
  'identity.error.domain': 'This email provider isn’t accepted.',
  'identity.error.code': 'Incorrect code.',
  'identity.error.expired': 'This code has expired. Resend it.',
  'identity.error.noPending': 'No change pending. Start again.',
  'identity.error.invalid': 'Check this field.',
  'identity.error.signedOut': 'Sign in again to continue.',
  'identity.error.rateLimited': 'Too many attempts. Try again later.',
  'identity.error.offline': 'No connection. Check your network and try again.',
  'identity.error.unavailable': 'The change didn’t go through. Try again.',
  'identity.error.nextChange': 'Next change possible on {date}.',
} as const satisfies IdentityCatalog;

export default en;
