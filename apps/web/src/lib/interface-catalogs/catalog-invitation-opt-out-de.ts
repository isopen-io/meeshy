import type { InvitationOptOutCatalog } from '@/lib/i18n-invitation-opt-out-catalog';

/** Le lien « ne plus recevoir d'invitation » — voir `catalog-invitation-opt-out-fr.ts`. */
const de = {
  'invitationOptOut.title': 'Keine Einladungen mehr erhalten?',
  'invitationOptOut.body': 'Niemand kann diese E-Mail-Adresse mehr zu Meeshy einladen.',
  'invitationOptOut.action': 'Nicht mehr einladen',
  'invitationOptOut.working': 'Wird abgemeldet…',
  'invitationOptOut.done.title': 'Erledigt',
  'invitationOptOut.done.body': 'Diese Adresse erhält keine Meeshy-Einladungen mehr.',
  'invitationOptOut.invalid': 'Dieser Link ist unvollständig oder ungültig. Öffne ihn aus der Einladungs-E-Mail.',
} as const satisfies InvitationOptOutCatalog;

export default de;
