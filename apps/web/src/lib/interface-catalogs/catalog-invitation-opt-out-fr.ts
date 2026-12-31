/**
 * LE LIEN « NE PLUS RECEVOIR D'INVITATION » (`/invitations/opt-out`, #19321) — la source des clés `invitationOptOut.*`.
 * Chargée AVEC la page (`lib/i18n-invitation-opt-out-catalog.ts`), jamais au démarrage.
 */
const fr = {
  'invitationOptOut.title': 'Ne plus recevoir d’invitation ?',
  'invitationOptOut.body': 'Plus personne ne pourra inviter cette adresse e-mail sur Meeshy.',
  'invitationOptOut.action': 'Ne plus m’inviter',
  'invitationOptOut.working': 'Désinscription…',
  'invitationOptOut.done.title': 'C’est noté',
  'invitationOptOut.done.body': 'Cette adresse ne recevra plus d’invitation Meeshy.',
  'invitationOptOut.invalid': 'Ce lien est incomplet ou n’est pas valable. Ouvrez-le depuis l’e-mail d’invitation.',
} as const;

export default fr;
