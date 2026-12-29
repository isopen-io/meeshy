import type { InvitationOptOutCatalog } from '@/lib/i18n-invitation-opt-out-catalog';

/** Le lien « ne plus recevoir d'invitation » — voir `catalog-invitation-opt-out-fr.ts`. */
const en = {
  'invitationOptOut.title': 'Stop receiving invitations?',
  'invitationOptOut.body': 'Nobody will be able to invite this email address to Meeshy any more.',
  'invitationOptOut.action': 'Stop inviting me',
  'invitationOptOut.working': 'Unsubscribing…',
  'invitationOptOut.done.title': 'You’re unsubscribed',
  'invitationOptOut.done.body': 'This address will not receive Meeshy invitations any more.',
  'invitationOptOut.invalid': 'This link is incomplete or not valid. Open it from the invitation email.',
} as const satisfies InvitationOptOutCatalog;

export default en;
